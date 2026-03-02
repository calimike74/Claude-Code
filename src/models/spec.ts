import { z } from "zod";

/**
 * Represents a single assessment objective within a specification.
 * E.g., AO1: "Demonstrate knowledge of music technology concepts"
 */
export const AssessmentObjectiveSchema = z.object({
  id: z.string(), // e.g. "AO1", "AO2"
  description: z.string(),
  weightingPercent: z.number().min(0).max(100),
});

export type AssessmentObjective = z.infer<typeof AssessmentObjectiveSchema>;

/**
 * A topic or content area within the spec.
 * Specs break down into areas → topics → sub-topics.
 */
export const SpecTopicSchema = z.object({
  id: z.string(), // e.g. "4.1.2"
  title: z.string(),
  description: z.string(),
  assessmentObjectives: z.array(z.string()), // AO ids this topic maps to
  parentId: z.string().optional(), // hierarchical nesting
  keywords: z.array(z.string()).default([]),
});

export type SpecTopic = z.infer<typeof SpecTopicSchema>;

/**
 * A content area groups related topics.
 * E.g., "Recording and Production Techniques"
 */
export const ContentAreaSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  topics: z.array(SpecTopicSchema),
});

export type ContentArea = z.infer<typeof ContentAreaSchema>;

/**
 * Represents a full exam component specification.
 * E.g., Pearson Edexcel Music Technology Component 4.
 */
export const ExamSpecSchema = z.object({
  id: z.string(),
  board: z.string(), // "Pearson Edexcel", "AQA", "OCR", etc.
  qualification: z.string(), // "A Level", "GCSE", etc.
  subject: z.string(), // "Music Technology"
  component: z.string(), // "Component 4: Recording and Production"
  year: z.string(), // spec year, e.g. "2017"
  totalMarks: z.number(),
  duration: z.string(), // e.g. "2 hours 15 minutes"
  assessmentObjectives: z.array(AssessmentObjectiveSchema),
  contentAreas: z.array(ContentAreaSchema),
  commandWords: z.record(z.string(), z.string()).default({}), // "evaluate" → definition
});

export type ExamSpec = z.infer<typeof ExamSpecSchema>;
