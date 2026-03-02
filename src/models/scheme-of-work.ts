import { z } from "zod";

/**
 * A single lesson within a scheme of work.
 */
export const LessonSchema = z.object({
  id: z.string(),
  weekNumber: z.number(),
  title: z.string(),
  topicIds: z.array(z.string()), // spec topics covered
  assessmentObjectives: z.array(z.string()),
  learningObjectives: z.array(z.string()),
  activities: z.array(z.string()).default([]),
  resources: z.array(z.string()).default([]),
  durationMinutes: z.number().default(60),
});

export type Lesson = z.infer<typeof LessonSchema>;

/**
 * A teacher's scheme of work — the curriculum plan that maps
 * spec content to teaching weeks.
 */
export const SchemeOfWorkSchema = z.object({
  id: z.string(),
  specId: z.string(),
  title: z.string(),
  academicYear: z.string(), // "2024-2025"
  totalWeeks: z.number(),
  lessonsPerWeek: z.number().default(1),
  lessons: z.array(LessonSchema),
});

export type SchemeOfWork = z.infer<typeof SchemeOfWorkSchema>;

/**
 * Time allocation summary — how many lessons each topic area gets.
 */
export const TopicAllocationSchema = z.object({
  topicId: z.string(),
  topicTitle: z.string(),
  allocatedLessons: z.number(),
  allocatedMinutes: z.number(),
  percentageOfCourse: z.number(),
});

export type TopicAllocation = z.infer<typeof TopicAllocationSchema>;
