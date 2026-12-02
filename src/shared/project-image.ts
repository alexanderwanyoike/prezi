import { z } from 'zod';
import { assetCreditSchema } from './asset-credit';

export const imageExtensionSchema = z.enum(['png', 'jpg', 'jpeg', 'webp', 'gif']);
export const projectImageSchema = assetCreditSchema.extend({
  id: z.uuid(),
  name: z.string().min(1).max(255),
  extension: imageExtensionSchema,
});

export const projectImageLimit = 32;
export type ProjectImage = z.infer<typeof projectImageSchema>;
