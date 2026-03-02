import { z } from "zod";

/**
 * Performance data for a single question or question part.
 */
export const QuestionPerformanceSchema = z.object({
  questionNumber: z.string(), // "3a", "5(ii)", etc.
  topicIds: z.array(z.string()), // spec topic IDs this question tests
  assessmentObjectives: z.array(z.string()), // AO ids
  maxMarks: z.number(),
  meanMark: z.number().optional(),
  facilityRate: z.number().min(0).max(1).optional(), // proportion scoring full marks
  discriminationIndex: z.number().optional(),
  commonErrors: z.array(z.string()).default([]),
  examinerCommentary: z.string().default(""),
  strengthsNoted: z.array(z.string()).default([]),
  weaknessesNoted: z.array(z.string()).default([]),
});

export type QuestionPerformance = z.infer<typeof QuestionPerformanceSchema>;

/**
 * A full examiner report for a single exam sitting.
 */
export const ExaminerReportSchema = z.object({
  id: z.string(),
  specId: z.string(), // links to ExamSpec.id
  session: z.string(), // "June 2023", "November 2022"
  year: z.number(),
  candidateCount: z.number().optional(),
  overallCommentary: z.string().default(""),
  questionPerformances: z.array(QuestionPerformanceSchema),
  recurringThemes: z.array(z.string()).default([]),
  adviceToTeachers: z.array(z.string()).default([]),
});

export type ExaminerReport = z.infer<typeof ExaminerReportSchema>;
