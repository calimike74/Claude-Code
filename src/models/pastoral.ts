import { z } from "zod";

/**
 * A single behaviour mark — positive or negative.
 * Schools record ~180,000 of these per year. Each one is a data point.
 */
export const BehaviourMarkSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  date: z.string(), // ISO date
  type: z.enum(["positive", "negative"]),
  category: z.string(), // e.g. "disruption", "lateness", "homework", "effort", "praise"
  points: z.number(), // positive or negative integer
  staffId: z.string(),
  subject: z.string().optional(), // which lesson this occurred in
  note: z.string().default(""),
});

export type BehaviourMark = z.infer<typeof BehaviourMarkSchema>;

/**
 * Daily attendance record for a student.
 */
export const AttendanceRecordSchema = z.object({
  studentId: z.string(),
  date: z.string(), // ISO date
  status: z.enum([
    "present",
    "absent-authorised",
    "absent-unauthorised",
    "late",
    "medical",
    "excluded",
  ]),
  session: z.enum(["am", "pm"]),
  minutesLate: z.number().default(0),
});

export type AttendanceRecord = z.infer<typeof AttendanceRecordSchema>;

/**
 * An academic data point — a grade or mark from an assessment.
 */
export const AcademicRecordSchema = z.object({
  studentId: z.string(),
  date: z.string(), // ISO date
  subject: z.string(),
  assessmentName: z.string(),
  grade: z.string().optional(), // letter grade if applicable
  markAchieved: z.number().optional(),
  markTotal: z.number().optional(),
  targetGrade: z.string().optional(),
  predictedGrade: z.string().optional(),
});

export type AcademicRecord = z.infer<typeof AcademicRecordSchema>;

/**
 * A student's basic profile.
 */
export const StudentProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  yearGroup: z.number(), // 7-13
  tutor: z.string(),
  headOfYear: z.string(),
  sen: z.boolean().default(false), // special educational needs
  pupilPremium: z.boolean().default(false),
  lookedAfterChild: z.boolean().default(false),
  subjects: z.array(z.string()).default([]),
});

export type StudentProfile = z.infer<typeof StudentProfileSchema>;

/**
 * A concern note raised by the system or a member of staff.
 */
export const ConcernNoteSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  raisedDate: z.string(), // ISO date
  raisedBy: z.string(), // "system" or staff name
  recipientRole: z.string(), // "Head of Year", "Form Tutor", "SENCO", etc.
  category: z.enum([
    "attendance-decline",
    "behaviour-escalation",
    "academic-decline",
    "combined-pattern",
    "isolation-concern",
    "sudden-change",
  ]),
  severity: z.enum(["low", "medium", "high", "critical"]),
  summary: z.string(),
  evidence: z.array(z.string()),
  suggestedActions: z.array(z.string()),
  status: z.enum(["open", "acknowledged", "in-progress", "resolved", "escalated"]).default("open"),
});

export type ConcernNote = z.infer<typeof ConcernNoteSchema>;

/**
 * An intervention record — what was done in response to a concern.
 */
export const InterventionSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  concernNoteId: z.string(), // links to the concern that triggered this
  date: z.string(), // ISO date
  type: z.enum([
    "check-in-conversation",
    "parent-contact",
    "mentoring",
    "timetable-adjustment",
    "referral-senco",
    "referral-safeguarding",
    "referral-external",
    "restorative-meeting",
    "report-card",
    "other",
  ]),
  staffId: z.string(),
  notes: z.string(),
  outcome: z.string().default(""),
  followUpDate: z.string().optional(), // ISO date for scheduled follow-up
});

export type Intervention = z.infer<typeof InterventionSchema>;

/**
 * A follow-up check — did the intervention happen? Did things improve?
 */
export const FollowUpSchema = z.object({
  id: z.string(),
  interventionId: z.string(),
  scheduledDate: z.string(), // ISO date
  completedDate: z.string().optional(),
  status: z.enum(["pending", "completed", "overdue", "cancelled"]),
  outcome: z.enum([
    "improved",
    "no-change",
    "deteriorated",
    "insufficient-data",
  ]).optional(),
  notes: z.string().default(""),
  furtherActionRequired: z.boolean().default(false),
});

export type FollowUp = z.infer<typeof FollowUpSchema>;

/**
 * The complete pastoral dataset for a school or year group.
 */
export const PastoralDatasetSchema = z.object({
  schoolName: z.string(),
  academicYear: z.string(),
  exportDate: z.string(),
  students: z.array(StudentProfileSchema),
  behaviourMarks: z.array(BehaviourMarkSchema),
  attendance: z.array(AttendanceRecordSchema),
  academicRecords: z.array(AcademicRecordSchema),
  concernNotes: z.array(ConcernNoteSchema).default([]),
  interventions: z.array(InterventionSchema).default([]),
  followUps: z.array(FollowUpSchema).default([]),
});

export type PastoralDataset = z.infer<typeof PastoralDatasetSchema>;
