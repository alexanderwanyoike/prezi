import { z } from 'zod';
import { rm } from 'node:fs/promises';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { voicePhrasesSchema } from '../../shared/voice-phrase';
import type { VoiceLink } from '../../shared/voice-link';
import type { VoicePhrase } from '../../shared/voice-phrase';
import { voiceTakeLimit } from '../../shared/voice-take';
import { readTranscriptFile } from '../transcription/transcript-file';
import type { TranscriptWord } from '../../shared/transcript';
import type { VoiceTake } from '../../shared/voice-take';
import {
  imageExtensionSchema,
  projectImageLimit,
  projectImageSchema,
} from '../../shared/project-image';
import { builtInSceneSources } from '../../shared/scene-sources';
import type { SourceCatalog } from '../../shared/reference-sources';
import { assetCreditSchema } from '../../shared/asset-credit';
import type { AssetCredit } from '../../shared/asset-credit';
import { fontCreditSchema } from '../../shared/fonts';
import type { FontCredit } from '../../shared/fonts';
import { projectAssets } from '../../shared/project-assets';
import { withoutSceneDraft } from '../../shared/scene-draft';
import { sceneInstallationSchema } from '../../shared/scene-definition';
import type { SceneInstallation } from '../../shared/scene-definition';
import { readArchive } from '../archive/read-archive';
import { writeArchive } from '../archive/write-archive';
import { AssetStore } from '../media/asset-store';
import { readProject, writeProject } from './project-files';
import { applyOperation } from './apply-operation';
import {
  createProject,
  editRequestSchema,
  projectArchiveVersion,
  projectSchema,
} from '../../shared/project';
import type { Project, ProjectSnapshot } from '../../shared/project';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

interface HistoryEntry {
  project: Project;
  label: string;
}

export class ProjectOwner {
  constructor(private readonly mediaWork = new MediaWork(new RenderWork())) {}

  installScene(input: SceneInstallation): Result<ProjectSnapshot> {
    const parsed = sceneInstallationSchema.safeParse(input);
    if (!parsed.success) return failure('INVALID_INPUT', 'The scene definition is invalid.');
    const request = parsed.data;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ kind: 'installScene', ...request }))
      .digest('hex');
    const cached = this.requests.get(request.requestId);
    if (cached)
      return cached.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(cached.snapshot) }
        : failure('REQUEST_REUSED', 'This request ID belongs to a different change.');
    if (this.pendingImports.has(request.requestId))
      return failure('REQUEST_REUSED', 'This request ID belongs to an import.');
    if (this.restarting || request.expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed while compiling. Read it and apply again.');
    if (!this.project.slides.some((slide) => slide.id === request.slideId))
      return failure('NOT_FOUND', 'The slide no longer exists.');
    const { drafts: currentDrafts, ...content } = this.project;
    const drafts = request.consumeDraft
      ? withoutSceneDraft(currentDrafts, request.slideId)
      : currentDrafts;
    const draft: Project = {
      ...content,
      ...(drafts ? { drafts } : {}),
      scenes: {
        ...this.project.scenes,
        [request.definition.id]: { ...request.definition, version: crypto.randomUUID() },
      },
      slides: this.project.slides.map((slide) =>
        slide.id === request.slideId
          ? {
              ...slide,
              scene: { definitionId: request.definition.id, properties: request.properties },
            }
          : slide,
      ),
    };
    if (!projectSchema.safeParse(draft).success)
      return failure('INVALID_INPUT', 'The scene properties do not match its definition.');
    if (!this.withinContentBudget(draft))
      return failure('INVALID_INPUT', 'The project exceeds its 8 MiB content budget.');
    this.past.push({ project: this.project, label: request.label });
    this.past = this.past.slice(-50);
    this.future = [];
    this.project = draft;
    this.revision += 1;
    this.listeners.forEach((listener) => {
      listener(this.snapshot());
    });
    const snapshot = this.snapshot();
    this.remember(request.requestId, fingerprint, snapshot);
    return { ok: true, value: snapshot };
  }

  private restarting = false;

  beginRestart(): Result<() => void> {
    if (this.restarting || this.fileBusy || this.pendingImports.size > 0)
      return failure('CONFLICT', 'Wait for the current operation before restarting.');
    this.restarting = true;
    return {
      ok: true,
      value: () => {
        this.restarting = false;
      },
    };
  }

  private readonly assets = new AssetStore();

  private readonly imageImportRequests = new Set<string>();

  mediaPath(id: string): string | undefined {
    return projectAssets(this.project).some(
      (asset) => asset.id === id && asset.extension !== 'json',
    )
      ? this.assets.path(id)
      : undefined;
  }

  approveVoiceTrack(
    slideId: string,
    expectedRevision: number,
    phrases: readonly VoicePhrase[],
    links?: VoiceLink[],
  ): Result<ProjectSnapshot> {
    if (this.restarting || this.fileBusy || expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed before voice approval.');
    const slide = this.project.slides.find(({ id }) => id === slideId);
    if (!slide?.stage) return failure('NOT_FOUND', 'The connected stage no longer exists.');
    const { stage } = slide;
    const checked = voicePhrasesSchema.safeParse(phrases);
    if (!checked.success) return failure('INVALID_INPUT', 'The voice phrases are invalid.');
    const next = {
      ...this.project,
      slides: this.project.slides.map((item) =>
        item.id === slideId
          ? { ...slide, stage: { ...stage, phrases: checked.data, ...(links ? { links } : {}) } }
          : item,
      ),
    };
    if (!projectSchema.safeParse(next).success)
      return failure('INVALID_INPUT', 'The approved phrases reference invalid takes.');
    if (!this.withinContentBudget(next))
      return failure('INVALID_INPUT', 'The project exceeds its 8 MiB content budget.');
    this.past.push({ project: this.project, label: 'Approve voice track' });
    this.past = this.past.slice(-50);
    this.future = [];
    this.editGroup = null;
    this.project = next;
    this.revision += 1;
    this.listeners.forEach((listener) => {
      listener(this.snapshot());
    });
    return { ok: true, value: this.snapshot() };
  }

  async readTranscript(takeId: string): Promise<Result<TranscriptWord[]>> {
    const take = this.project.takes?.find(({ id }) => id === takeId);
    const path = take?.transcriptId && this.assets.path(take.transcriptId);
    if (take?.transcriptWordCount === undefined || !path)
      return failure('NOT_FOUND', 'This take has no transcript.');
    return readTranscriptFile(path, takeId, take.transcriptWordCount, take.durationMs);
  }

  async installTranscript(
    takeId: string,
    expectedRevision: number,
    words: TranscriptWord[],
    signal: AbortSignal,
  ): Promise<Result<ProjectSnapshot>> {
    const cancelled = () => signal.aborted;
    const busy = () => this.fileBusy;
    if (cancelled()) return failure('CANCELLED', 'Transcription cancelled.');
    if (this.restarting || busy() || expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed during transcription.');
    const take = this.project.takes?.find(({ id }) => id === takeId);
    if (!take) return failure('NOT_FOUND', 'The take no longer exists.');
    if (take.transcriptId) return failure('CONFLICT', 'This take already has a transcript.');
    const projectId = this.project.id;
    const sourcePath = this.mediaPath(takeId);
    if (!sourcePath) return failure('NOT_FOUND', 'The voice take is missing.');
    const unchanged = () => {
      const current = this.project.takes?.find(({ id }) => id === takeId);
      return (
        this.project.id === projectId &&
        this.mediaPath(takeId) === sourcePath &&
        current?.durationMs === take.durationMs &&
        current.extension === take.extension &&
        !current.transcriptId
      );
    };
    const id = crypto.randomUUID();
    const written = await this.assets.recordTranscript(id, take, words);
    if (!written.ok) return written;
    let result: Result<ProjectSnapshot>;
    if (cancelled()) result = failure('CANCELLED', 'Transcription cancelled.');
    else if (busy() || this.restarting || !unchanged())
      result = failure('CONFLICT', 'The voice take changed during transcription.');
    else
      result = this.edit(
        {
          requestId: crypto.randomUUID(),
          expectedRevision: this.revision,
          label: 'Transcribe voice take',
          operations: [
            { type: 'setTranscript', takeId, transcript: { id, wordCount: words.length } },
          ],
        },
        undefined,
        undefined,
        id,
      );
    if (!result.ok) await this.assets.discardTranscript(id);
    return result;
  }

  dispose(): Promise<Result<void>> {
    return this.assets.dispose();
  }

  private pendingImports = new Map<
    string,
    { fingerprint: string; result: Promise<Result<ProjectSnapshot>> }
  >();

  async importMedia(
    path: string,
    slideId: string,
    expectedRevision: number,
    requestId?: string,
    credit: AssetCredit = {},
    replace = false,
  ): Promise<Result<ProjectSnapshot>> {
    const metadata = assetCreditSchema.safeParse(credit);
    if (!metadata.success) return failure('INVALID_INPUT', 'The media credits are invalid.');
    const id = requestId ?? crypto.randomUUID();
    if (!z.string().min(1).max(100).safeParse(id).success)
      return failure('INVALID_INPUT', 'A valid import request ID is required.');
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          kind: 'importMedia',
          path,
          slideId,
          expectedRevision,
          credit: metadata.data,
          replace,
        }),
      )
      .digest('hex');
    const cached = this.requests.get(id);
    if (cached)
      return cached.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(cached.snapshot) }
        : failure('REQUEST_REUSED', 'This request ID already belongs to a different edit.');
    const pending = this.pendingImports.get(id);
    if (pending)
      return pending.fingerprint === fingerprint
        ? pending.result
        : failure('REQUEST_REUSED', 'This request ID already belongs to a different import.');
    if (
      this.restarting ||
      this.fileBusy ||
      this.pendingImports.size > 0 ||
      expectedRevision !== this.revision
    )
      return failure('CONFLICT', 'The project changed or a file operation is running.');
    if (
      !z.uuid().safeParse(slideId).success ||
      !this.project.slides.some((slide) => slide.id === slideId)
    )
      return failure('NOT_FOUND', 'The slide no longer exists.');
    const previous = this.project.slides.find((slide) => slide.id === slideId)?.media;
    if (replace && !previous) return failure('NOT_FOUND', 'This slide has no media to replace.');
    const run = async (): Promise<Result<ProjectSnapshot>> => {
      const imported = await this.assets.import(path);
      if (!imported.ok) return imported;
      if (replace && previous && previous.kind !== imported.value.kind)
        return failure('INVALID_INPUT', `Choose a replacement ${previous.kind} file.`);
      const media = { ...(replace ? previous : {}), ...imported.value, ...metadata.data };
      const result = this.edit({
        requestId: crypto.randomUUID(),
        expectedRevision,
        label: `${requestId ? 'Agent: ' : ''}${replace ? 'Locate media' : 'Import media'}`,
        operations: [{ type: 'updateSlide', slideId, patch: { media } }],
      });
      if (result.ok) this.remember(id, fingerprint, result.value);
      return result;
    };
    const result = run();
    this.pendingImports.set(id, { fingerprint, result });
    try {
      return await result;
    } finally {
      this.pendingImports.delete(id);
    }
  }

  async importImage(
    path: string,
    expectedRevision: number,
    requestId: string,
    credit: AssetCredit = {},
  ): Promise<Result<ProjectSnapshot>> {
    const metadata = assetCreditSchema.safeParse(credit);
    if (!metadata.success || !z.string().min(1).max(100).safeParse(requestId).success)
      return failure('INVALID_INPUT', 'The image import metadata is invalid.');
    if (!imageExtensionSchema.safeParse(extname(path).slice(1).toLowerCase()).success)
      return failure('INVALID_INPUT', 'Choose a PNG, JPEG, WebP or GIF image.');
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({ kind: 'importImage', path, expectedRevision, credit: metadata.data }),
      )
      .digest('hex');
    const cached = this.requests.get(requestId);
    if (cached)
      return cached.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(cached.snapshot) }
        : failure('REQUEST_REUSED', 'This request ID belongs to a different change.');
    const pending = this.pendingImports.get(requestId);
    if (pending)
      return pending.fingerprint === fingerprint
        ? pending.result
        : failure('REQUEST_REUSED', 'This request ID belongs to a different import.');
    if (
      this.restarting ||
      this.fileBusy ||
      this.pendingImports.size ||
      expectedRevision !== this.revision
    )
      return failure('CONFLICT', 'The project changed or a file operation is running.');
    if ((this.project.images?.length ?? 0) >= projectImageLimit)
      return failure('INVALID_INPUT', 'A project supports up to 32 shared images.');
    const run = async (): Promise<Result<ProjectSnapshot>> => {
      const imported = await this.assets.import(path);
      if (!imported.ok) return imported;
      const image = projectImageSchema.safeParse({ ...imported.value, ...metadata.data });
      if (!image.success) return failure('INVALID_INPUT', 'The project image is invalid.');
      const registrationId = crypto.randomUUID();
      this.imageImportRequests.add(registrationId);
      try {
        const result = this.edit({
          requestId: registrationId,
          expectedRevision,
          label: 'Agent: Import image',
          operations: [{ type: 'addImage', image: image.data }],
        });
        if (result.ok) this.remember(requestId, fingerprint, result.value);
        return result;
      } finally {
        this.imageImportRequests.delete(registrationId);
      }
    };
    this.fileBusy = true;
    const result = run();
    this.pendingImports.set(requestId, { fingerprint, result });
    try {
      return await result;
    } finally {
      this.pendingImports.delete(requestId);
      this.fileBusy = false;
    }
  }

  async importTake(
    path: string,
    expectedRevision: number,
    requestId: string = crypto.randomUUID(),
  ): Promise<Result<ProjectSnapshot>> {
    if (!z.string().min(1).max(100).safeParse(requestId).success)
      return failure('INVALID_INPUT', 'The take import request ID is invalid.');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ kind: 'importTake', path, expectedRevision }))
      .digest('hex');
    const cached = this.requests.get(requestId);
    if (cached)
      return cached.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(cached.snapshot) }
        : failure('REQUEST_REUSED', 'This request ID belongs to a different change.');
    const pending = this.pendingImports.get(requestId);
    if (pending)
      return pending.fingerprint === fingerprint
        ? pending.result
        : failure('REQUEST_REUSED', 'This request ID belongs to a different import.');
    if (
      this.restarting ||
      this.fileBusy ||
      this.pendingImports.size ||
      expectedRevision !== this.revision
    )
      return failure('CONFLICT', 'The project changed or a file operation is running.');
    if ((this.project.takes?.length ?? 0) >= voiceTakeLimit)
      return failure('INVALID_INPUT', 'A project supports up to 32 voice takes.');
    const run = async (): Promise<Result<ProjectSnapshot>> => {
      const imported = await this.assets.importTake(path, this.mediaWork);
      if (!imported.ok) return imported;
      const result = this.edit(
        {
          requestId: crypto.randomUUID(),
          expectedRevision,
          label: 'Import voice take',
          operations: [{ type: 'addTake', take: imported.value }],
        },
        undefined,
        imported.value,
      );
      if (result.ok) this.remember(requestId, fingerprint, result.value);
      return result;
    };
    this.fileBusy = true;
    const result = run();
    this.pendingImports.set(requestId, { fingerprint, result });
    try {
      return await result;
    } finally {
      this.pendingImports.delete(requestId);
      this.fileBusy = false;
    }
  }

  async importFont(
    path: string,
    expectedRevision: number,
    requestId: string = crypto.randomUUID(),
    input: FontCredit = {},
    replaceFontId: string | null = null,
  ): Promise<Result<ProjectSnapshot>> {
    const parsed = fontCreditSchema.safeParse(input);
    if (!parsed.success || !z.string().min(1).max(100).safeParse(requestId).success)
      return failure('INVALID_INPUT', 'The font import metadata is invalid.');
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          kind: 'importFont',
          path,
          expectedRevision,
          credit: parsed.data,
          replaceFontId,
        }),
      )
      .digest('hex');
    const cached = this.requests.get(requestId);
    if (cached)
      return cached.fingerprint === fingerprint
        ? { ok: true, value: structuredClone(cached.snapshot) }
        : failure('REQUEST_REUSED', 'This request ID belongs to a different change.');
    const pending = this.pendingImports.get(requestId);
    if (pending)
      return pending.fingerprint === fingerprint
        ? pending.result
        : failure('REQUEST_REUSED', 'This request ID belongs to a different import.');
    if (
      this.restarting ||
      this.fileBusy ||
      this.pendingImports.size ||
      expectedRevision !== this.revision
    )
      return failure('CONFLICT', 'The project changed or a file operation is running.');
    const previous = this.project.fonts?.find((font) => font.id === replaceFontId);
    if (replaceFontId !== null && !previous)
      return failure('NOT_FOUND', 'The font no longer exists.');
    if (!previous && (this.project.fonts?.length ?? 0) >= 16)
      return failure('INVALID_INPUT', 'A project supports up to 16 imported fonts.');
    const run = async (): Promise<Result<ProjectSnapshot>> => {
      const imported = await this.assets.importFont(
        path,
        fontCreditSchema.parse({ ...previous, ...parsed.data }),
      );
      if (!imported.ok) return imported;
      const result = this.edit({
        requestId: crypto.randomUUID(),
        expectedRevision,
        label: previous ? 'Locate font' : 'Import font',
        operations: [
          previous
            ? { type: 'replaceFont', fontId: previous.id, font: imported.value }
            : { type: 'addFont', font: imported.value },
        ],
      });
      if (result.ok) this.remember(requestId, fingerprint, result.value);
      return result;
    };
    this.fileBusy = true;
    const result = run();
    this.pendingImports.set(requestId, { fingerprint, result });
    try {
      return await result;
    } finally {
      this.pendingImports.delete(requestId);
      this.fileBusy = false;
    }
  }

  private referenceSources: Project['sources'];

  private referenceContentBytes = 0;

  private withinContentBudget(project: Project): boolean {
    return (
      Buffer.byteLength(JSON.stringify(project, null, 2)) + this.referenceContentBytes + 1 <=
      8 * 1024 * 1024
    );
  }

  private sourceCatalogId: string = crypto.randomUUID();

  sourceCatalog(): SourceCatalog {
    return {
      id: this.sourceCatalogId,
      files: structuredClone(this.referenceSources ?? builtInSceneSources),
    };
  }

  private project: Project = createProject();

  private revision = 0;

  private past: HistoryEntry[] = [];

  private future: HistoryEntry[] = [];

  private savedContent = JSON.stringify(this.project);

  private filePath: string | null = null;

  private fileBusy = false;

  private requests = new Map<string, { fingerprint: string; snapshot: ProjectSnapshot }>();

  private listeners = new Set<(snapshot: ProjectSnapshot) => void>();

  snapshot(): ProjectSnapshot {
    return {
      project: structuredClone(this.project),
      sourceCatalogId: this.sourceCatalogId,
      revision: this.revision,
      dirty: JSON.stringify(this.project) !== this.savedContent,
      undoLabel: this.past.at(-1)?.label ?? null,
      redoLabel: this.future.at(-1)?.label ?? null,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      filePath: this.filePath,
    };
  }

  subscribe(listener: (snapshot: ProjectSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async reset(expectedRevision: number): Promise<Result<ProjectSnapshot>> {
    if (this.restarting || this.fileBusy || expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed or a file operation is running.');
    this.fileBusy = true;
    try {
      this.referenceSources = undefined;
      this.referenceContentBytes = 0;
      this.sourceCatalogId = crypto.randomUUID();
      this.project = createProject();
      this.savedContent = JSON.stringify(this.project);
      this.filePath = null;
      this.revision += 1;
      this.past = [];
      this.future = [];
      this.requests.clear();
      this.listeners.forEach((listener) => {
        listener(this.snapshot());
      });
      const released = await this.assets.releaseArchives();
      if (!released.ok) process.stderr.write(`${released.error.message}\n`);
      return { ok: true, value: this.snapshot() };
    } finally {
      this.fileBusy = false;
    }
  }

  async save(path: string): Promise<Result<ProjectSnapshot>> {
    if (this.restarting || this.fileBusy)
      return failure('CONFLICT', 'Another file operation or restart is still running.');
    if (!this.withinContentBudget(this.project))
      return failure('INVALID_INPUT', 'The project exceeds its 8 MiB content budget.');
    if (!path.toLowerCase().endsWith('.prezi') && projectArchiveVersion(this.project) === 2)
      return failure('INVALID_INPUT', 'Use a .prezi file to save connected content.');
    this.fileBusy = true;
    const content = structuredClone(this.project);
    const project: Project = this.referenceSources
      ? { ...content, sources: this.referenceSources }
      : content;
    try {
      const media = projectAssets(project);
      let result: Result<void>;
      if (path.toLowerCase().endsWith('.prezi')) {
        result = await writeArchive(path, project, (id) => this.assets.path(id));
      } else {
        const copied = await this.assets.save(path, media);
        if (!copied.ok) return copied;
        result = await writeProject(path, project);
      }
      if (!result.ok) return result;
      this.savedContent = JSON.stringify(content);
      this.filePath = path;
      if (!path.toLowerCase().endsWith('.prezi')) this.assets.remember(path, media);
      this.listeners.forEach((listener) => {
        listener(this.snapshot());
      });
      return { ok: true, value: this.snapshot() };
    } finally {
      this.fileBusy = false;
    }
  }

  async open(path: string, expectedRevision: number): Promise<Result<ProjectSnapshot>> {
    if (this.restarting || this.fileBusy || expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed or another file operation is running.');
    this.fileBusy = true;
    try {
      let project: Project;
      let archiveDirectory: string | undefined;
      if (path.toLowerCase().endsWith('.prezi')) {
        const archived = await readArchive(path);
        if (!archived.ok) return archived;
        if (expectedRevision !== this.revision) {
          await rm(archived.value.directory, { recursive: true, force: true });
          return failure('CONFLICT', 'The project was edited while opening. Try again.');
        }
        project = archived.value.project;
        archiveDirectory = archived.value.directory;
        this.assets.adopt(archived.value.directory, archived.value.assets);
      } else {
        const result = await readProject(path);
        if (!result.ok) return result;
        if (expectedRevision !== this.revision)
          return failure('CONFLICT', 'The project was edited while opening. Try again.');
        project = result.value;
        this.assets.remember(path, projectAssets(project));
      }
      const { sources, ...content } = project;
      this.referenceSources = sources;
      // Catalog fields share the document's root braces; account for their JSON once on open.
      this.referenceContentBytes = sources
        ? Buffer.byteLength(JSON.stringify({ sources }, null, 2)) - 2
        : 0;
      this.sourceCatalogId = crypto.randomUUID();
      this.project = content;
      this.savedContent = JSON.stringify(this.project);
      this.filePath = path;
      this.revision += 1;
      this.past = [];
      this.future = [];
      this.requests.clear();
      this.listeners.forEach((listener) => {
        listener(this.snapshot());
      });
      const released = await this.assets.releaseArchives(archiveDirectory);
      if (!released.ok) process.stderr.write(`${released.error.message}\n`);
      return { ok: true, value: this.snapshot() };
    } finally {
      this.fileBusy = false;
    }
  }

  undo(expectedRevision: number, requestId?: string): Result<ProjectSnapshot> {
    return this.restoreHistory(expectedRevision, this.past, this.future, 'undo', requestId);
  }

  redo(expectedRevision: number, requestId?: string): Result<ProjectSnapshot> {
    return this.restoreHistory(expectedRevision, this.future, this.past, 'redo', requestId);
  }

  private restoreHistory(
    expectedRevision: number,
    from: HistoryEntry[],
    to: HistoryEntry[],
    direction: 'undo' | 'redo',
    requestId: string = crypto.randomUUID(),
  ): Result<ProjectSnapshot> {
    if (!z.string().min(1).max(100).safeParse(requestId).success)
      return failure('INVALID_INPUT', 'The history request ID is invalid.');
    if (this.pendingImports.has(requestId))
      return failure('REQUEST_REUSED', 'This request ID belongs to a pending import.');
    const fingerprint = JSON.stringify({ direction, expectedRevision });
    const cached = this.requests.get(requestId);
    if (cached) {
      if (cached.fingerprint !== fingerprint)
        return failure('REQUEST_REUSED', 'This request ID already belongs to a different edit.');
      return { ok: true, value: structuredClone(cached.snapshot) };
    }
    if (this.restarting || expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed. Read its latest revision and retry.');
    const previous = from.pop();
    if (!previous) return failure('INVALID_INPUT', 'There is no history in that direction.');
    to.push({ project: this.project, label: previous.label });
    this.project = previous.project;
    this.revision += 1;
    this.listeners.forEach((listener) => {
      listener(this.snapshot());
    });
    const snapshot = this.snapshot();
    this.remember(requestId, fingerprint, snapshot);
    return { ok: true, value: snapshot };
  }

  private editGroup: { id: string; revision: number } | null = null;

  editFromDesktop(input: unknown, historyGroup?: string): Result<ProjectSnapshot> {
    return this.edit(input, historyGroup, undefined, undefined, true);
  }

  edit(
    input: unknown,
    historyGroup?: string,
    importedTake?: VoiceTake,
    installedTranscriptId?: string,
    ownerEdit = false,
  ): Result<ProjectSnapshot> {
    if (historyGroup !== undefined && !z.uuid().safeParse(historyGroup).success)
      return failure('INVALID_INPUT', 'The editor history group is invalid.');
    const parsed = editRequestSchema.safeParse(input);
    if (!parsed.success) return failure('INVALID_INPUT', 'The edit request is invalid.');
    if (this.pendingImports.has(parsed.data.requestId))
      return failure('REQUEST_REUSED', 'This request ID belongs to a pending import.');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ ...parsed.data, historyGroup, ownerEdit }))
      .digest('hex');
    const cached = this.requests.get(parsed.data.requestId);
    if (cached) {
      if (cached.fingerprint !== fingerprint)
        return failure('REQUEST_REUSED', 'This request ID already belongs to a different edit.');
      return { ok: true, value: structuredClone(cached.snapshot) };
    }
    if (this.restarting || parsed.data.expectedRevision !== this.revision)
      return failure('CONFLICT', 'The project changed. Read its latest revision and retry.');
    if (
      parsed.data.operations.some(
        (operation) =>
          operation.type === 'addImage' && !this.imageImportRequests.has(parsed.data.requestId),
      )
    )
      return failure('INVALID_INPUT', 'Use image import to register a shared image.');
    if (
      parsed.data.operations.some(
        (operation) =>
          operation.type === 'addTake' &&
          (operation.take.id !== importedTake?.id || !this.assets.path(operation.take.id)),
      )
    )
      return failure('INVALID_INPUT', 'Use voice import to register a recording.');
    if (
      parsed.data.operations.some(
        (operation) =>
          operation.type === 'setTranscript' &&
          (operation.transcript.id !== installedTranscriptId ||
            !this.assets.path(operation.transcript.id)),
      )
    )
      return failure('INVALID_INPUT', 'Use transcription to register a transcript.');
    const problem = parsed.data.operations.reduce<Result<Project>>(
      (result, operation) =>
        result.ok ? applyOperation(result.value, operation, ownerEdit) : result,
      { ok: true, value: this.project },
    );
    if (!problem.ok) return problem;
    if (!this.withinContentBudget(problem.value))
      return failure('INVALID_INPUT', 'The project exceeds its 8 MiB content budget.');
    if (
      !historyGroup ||
      this.editGroup?.id !== historyGroup ||
      this.editGroup.revision !== this.revision
    )
      this.past.push({ project: this.project, label: parsed.data.label });
    this.past = this.past.slice(-50);
    this.future = [];
    this.project = problem.value;
    this.revision += 1;
    this.editGroup = historyGroup ? { id: historyGroup, revision: this.revision } : null;
    this.listeners.forEach((listener) => {
      listener(this.snapshot());
    });
    const snapshot = this.snapshot();
    this.remember(parsed.data.requestId, fingerprint, snapshot);
    return { ok: true, value: snapshot };
  }

  private remember(requestId: string, fingerprint: string, snapshot: ProjectSnapshot): void {
    this.requests.set(requestId, { fingerprint, snapshot: { ...snapshot, project: this.project } });
    if (this.requests.size > 128) {
      const oldest = this.requests.keys().next().value;
      if (oldest) this.requests.delete(oldest);
    }
  }
}
