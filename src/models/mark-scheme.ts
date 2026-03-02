import { z } from "zod";

/**
 * A single marking criterion within a mark band.
 */
export const MarkingCriterionSchema = z.object({
  description: z.string(),
  marks: z.number(),
  assessmentObjective: z.string().optional(),
});

export type MarkingCriterion = z.infer<typeof MarkingCriterionSchema>;

/**
 * A band descriptor for levels-based marking.
 * E.g., Band 3 (7-9 marks): "Thorough analysis with clear examples..."
 */
export const BandDescriptorSchema = z.object({
  band: z.number(),
  markRange: z.object({
    min: z.number(),
    max: z.number(),
  }),
  descriptor: z.string(),
  criteria: z.array(MarkingCriterionSchema).default([]),
});

export type BandDescriptor = z.infer<typeof BandDescriptorSchema>;

/**
 * Mark scheme for a single question.
 */
export const QuestionMarkSchemeSchema = z.object({
  questionNumber: z.string(),
  topicIds: z.array(z.string()),
  assessmentObjectives: z.array(z.string()),
  maxMarks: z.number(),
  markingType: z.enum(["point-based", "levels-based", "holistic"]),
  pointBasedMarks: z.array(MarkingCriterionSchema).optional(),
  bandDescriptors: z.array(BandDescriptorSchema).optional(),
  indicativeContent: z.array(z.string()).default([]),
  commonAcceptableAnswers: z.array(z.string()).default([]),
  commandWord: z.string().optional(), // "evaluate", "describe", "explain"
});

export type QuestionMarkScheme = z.infer<typeof QuestionMarkSchemeSchema>;

/**
 * Full mark scheme for an exam paper.
 */
export const PaperMarkSchemeSchema = z.object({
  id: z.string(),
  specId: z.string(),
  session: z.string(),
  year: z.number(),
  questions: z.array(QuestionMarkSchemeSchema),
});

export type PaperMarkScheme = z.infer<typeof PaperMarkSchemeSchema>;
