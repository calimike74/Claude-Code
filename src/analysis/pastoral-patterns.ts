import {
  StudentProfile,
  BehaviourMark,
  AttendanceRecord,
  AcademicRecord,
  ConcernNote,
  Intervention,
  FollowUp,
} from "../models/pastoral.js";

/**
 * A student-level risk profile combining all pastoral data sources.
 */
export interface StudentRiskProfile {
  studentId: string;
  studentName: string;
  yearGroup: number;

  /** Overall risk score (0-100, higher = more concern) */
  riskScore: number;

  /** Risk tier for quick triage */
  riskTier: "critical" | "high" | "medium" | "low";

  /** Individual signal scores that contribute to the overall risk */
  signals: RiskSignal[];

  /** Whether the student's trajectory is improving, stable, or declining */
  trajectory: "improving" | "stable" | "declining";

  /** Flagged as a vulnerable group member */
  vulnerabilityFlags: string[];

  /** Open concerns that haven't been resolved */
  openConcerns: number;

  /** Overdue follow-ups */
  overdueFollowUps: number;
}

export interface RiskSignal {
  category:
    | "attendance-decline"
    | "behaviour-escalation"
    | "academic-decline"
    | "isolation"
    | "sudden-change"
    | "persistent-negative"
    | "attendance-pattern"
    | "cross-domain";
  score: number; // 0-25 contribution to overall risk
  description: string;
  evidence: string[];
  windowDays: number; // the time window this signal covers
}

/**
 * Pastoral Pattern Detection Engine.
 *
 * This is where the intelligence lives. It combines behaviour marks,
 * attendance data, and academic performance to identify students whose
 * patterns match early warning signs — before a crisis point.
 *
 * The gap in schools isn't the data (they have ~180,000 behaviour marks
 * per year) — it's that no one cross-references across domains.
 * A student who is late twice, has two behaviour marks, and dropped
 * a grade in maths might not trigger any individual system's threshold,
 * but the combined pattern is a clear early warning sign.
 */
export class PastoralPatternEngine {
  constructor(
    private students: StudentProfile[],
    private behaviourMarks: BehaviourMark[],
    private attendance: AttendanceRecord[],
    private academicRecords: AcademicRecord[],
    private concerns: ConcernNote[] = [],
    private interventions: Intervention[] = [],
    private followUps: FollowUp[] = []
  ) {}

  /**
   * Analyze all students and produce risk profiles sorted by risk score.
   */
  analyzeAll(referenceDate?: string): StudentRiskProfile[] {
    const refDate = referenceDate ?? new Date().toISOString().slice(0, 10);
    const profiles: StudentRiskProfile[] = [];

    for (const student of this.students) {
      profiles.push(this.analyzeStudent(student, refDate));
    }

    profiles.sort((a, b) => b.riskScore - a.riskScore);
    return profiles;
  }

  /**
   * Analyze a single student across all data sources.
   */
  analyzeStudent(student: StudentProfile, referenceDate: string): StudentRiskProfile {
    const signals: RiskSignal[] = [];

    const studentBehaviour = this.behaviourMarks.filter(
      (b) => b.studentId === student.id
    );
    const studentAttendance = this.attendance.filter(
      (a) => a.studentId === student.id
    );
    const studentAcademics = this.academicRecords.filter(
      (a) => a.studentId === student.id
    );
    const studentConcerns = this.concerns.filter(
      (c) => c.studentId === student.id
    );
    const studentInterventions = this.interventions.filter(
      (i) => i.studentId === student.id
    );

    // --- Signal 1: Attendance decline (comparing recent 30 days vs prior 30 days) ---
    const attendanceSignal = this.detectAttendanceDecline(
      studentAttendance,
      referenceDate
    );
    if (attendanceSignal) signals.push(attendanceSignal);

    // --- Signal 2: Behaviour escalation ---
    const behaviourSignal = this.detectBehaviourEscalation(
      studentBehaviour,
      referenceDate
    );
    if (behaviourSignal) signals.push(behaviourSignal);

    // --- Signal 3: Academic decline ---
    const academicSignal = this.detectAcademicDecline(studentAcademics);
    if (academicSignal) signals.push(academicSignal);

    // --- Signal 4: Attendance patterns (specific day absences, post-weekend) ---
    const patternSignal = this.detectAttendancePatterns(
      studentAttendance,
      referenceDate
    );
    if (patternSignal) signals.push(patternSignal);

    // --- Signal 5: Isolation (positive marks disappearing) ---
    const isolationSignal = this.detectIsolation(
      studentBehaviour,
      referenceDate
    );
    if (isolationSignal) signals.push(isolationSignal);

    // --- Signal 6: Sudden change (sharp shift in any metric) ---
    const suddenChangeSignal = this.detectSuddenChange(
      studentBehaviour,
      studentAttendance,
      referenceDate
    );
    if (suddenChangeSignal) signals.push(suddenChangeSignal);

    // --- Signal 7: Cross-domain correlation ---
    const crossDomainSignal = this.detectCrossDomainPattern(
      studentBehaviour,
      studentAttendance,
      studentAcademics,
      referenceDate
    );
    if (crossDomainSignal) signals.push(crossDomainSignal);

    // Calculate overall risk score (capped at 100)
    const rawScore = signals.reduce((sum, s) => sum + s.score, 0);
    const riskScore = Math.min(100, rawScore);

    // Determine risk tier
    let riskTier: StudentRiskProfile["riskTier"];
    if (riskScore >= 70) riskTier = "critical";
    else if (riskScore >= 45) riskTier = "high";
    else if (riskScore >= 25) riskTier = "medium";
    else riskTier = "low";

    // Determine trajectory
    const trajectory = this.computeTrajectory(
      studentBehaviour,
      studentAttendance,
      referenceDate
    );

    // Vulnerability flags
    const vulnerabilityFlags: string[] = [];
    if (student.sen) vulnerabilityFlags.push("SEN");
    if (student.pupilPremium) vulnerabilityFlags.push("Pupil Premium");
    if (student.lookedAfterChild) vulnerabilityFlags.push("Looked After Child");

    // Open concerns
    const openConcerns = studentConcerns.filter(
      (c) => c.status === "open" || c.status === "acknowledged"
    ).length;

    // Overdue follow-ups
    const studentFollowUps = this.followUps.filter((f) => {
      const intervention = studentInterventions.find(
        (i) => i.id === f.interventionId
      );
      return intervention !== undefined;
    });
    const overdueFollowUps = studentFollowUps.filter(
      (f) => f.status === "pending" && f.scheduledDate < referenceDate
    ).length;

    return {
      studentId: student.id,
      studentName: student.name,
      yearGroup: student.yearGroup,
      riskScore,
      riskTier,
      signals,
      trajectory,
      vulnerabilityFlags,
      openConcerns,
      overdueFollowUps,
    };
  }

  private detectAttendanceDecline(
    records: AttendanceRecord[],
    referenceDate: string
  ): RiskSignal | null {
    const recentWindow = this.daysAgo(referenceDate, 30);
    const priorWindow = this.daysAgo(referenceDate, 60);

    const recent = records.filter(
      (r) => r.date >= recentWindow && r.date <= referenceDate
    );
    const prior = records.filter(
      (r) => r.date >= priorWindow && r.date < recentWindow
    );

    if (prior.length === 0 || recent.length === 0) return null;

    const recentRate = this.attendanceRate(recent);
    const priorRate = this.attendanceRate(prior);
    const decline = priorRate - recentRate;

    if (decline < 0.05) return null; // less than 5% decline — not significant

    const evidence: string[] = [
      `Attendance dropped from ${(priorRate * 100).toFixed(1)}% to ${(recentRate * 100).toFixed(1)}% over 30 days`,
    ];

    if (recentRate < 0.9) {
      evidence.push(
        `Current attendance ${(recentRate * 100).toFixed(1)}% is below 90% threshold (persistent absence)`
      );
    }

    // Score: 5-25 based on severity
    const score = Math.min(25, Math.round(decline * 100));

    return {
      category: "attendance-decline",
      score,
      description: `Attendance has declined by ${(decline * 100).toFixed(1)} percentage points in the last 30 days`,
      evidence,
      windowDays: 30,
    };
  }

  private detectBehaviourEscalation(
    marks: BehaviourMark[],
    referenceDate: string
  ): RiskSignal | null {
    const recentWindow = this.daysAgo(referenceDate, 14);
    const priorWindow = this.daysAgo(referenceDate, 42); // 6 weeks back

    const recent = marks.filter(
      (m) =>
        m.type === "negative" &&
        m.date >= recentWindow &&
        m.date <= referenceDate
    );
    const prior = marks.filter(
      (m) =>
        m.type === "negative" &&
        m.date >= priorWindow &&
        m.date < recentWindow
    );

    if (recent.length === 0) return null;

    // Compare rates (per week)
    const recentPerWeek = recent.length / 2;
    const priorPerWeek = prior.length > 0 ? prior.length / 4 : 0;

    const evidence: string[] = [
      `${recent.length} negative marks in last 14 days (${recentPerWeek.toFixed(1)}/week)`,
    ];

    if (priorPerWeek > 0) {
      evidence.push(
        `Up from ${priorPerWeek.toFixed(1)}/week in the prior 4 weeks`
      );
    }

    // Categorize by type
    const categories = new Map<string, number>();
    for (const m of recent) {
      categories.set(m.category, (categories.get(m.category) ?? 0) + 1);
    }
    const topCategories = [...categories.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    if (topCategories.length > 0) {
      evidence.push(
        `Categories: ${topCategories.map(([cat, count]) => `${cat} (${count})`).join(", ")}`
      );
    }

    // Score based on volume and escalation
    let score = Math.min(25, recent.length * 3);
    if (priorPerWeek > 0 && recentPerWeek > priorPerWeek * 1.5) {
      score = Math.min(25, score + 5); // bonus for escalation
    }

    if (score < 6) return null;

    return {
      category: "behaviour-escalation",
      score,
      description: `Behaviour incidents have escalated: ${recentPerWeek.toFixed(1)} negative marks/week over the last 14 days`,
      evidence,
      windowDays: 14,
    };
  }

  private detectAcademicDecline(
    records: AcademicRecord[]
  ): RiskSignal | null {
    if (records.length < 2) return null;

    // Sort by date
    const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date));

    // Check for grade drops — compare most recent to earlier assessments
    const gradeScale: Record<string, number> = {
      "A*": 9, A: 8, B: 7, C: 6, D: 5, E: 4, F: 3, G: 2, U: 1,
      "9": 9, "8": 8, "7": 7, "6": 6, "5": 5, "4": 4, "3": 3, "2": 2, "1": 1,
    };

    const evidence: string[] = [];
    let totalDrop = 0;
    let subjectsDeclined = 0;

    // Group by subject
    const bySubject = new Map<string, AcademicRecord[]>();
    for (const r of sorted) {
      const existing = bySubject.get(r.subject) ?? [];
      existing.push(r);
      bySubject.set(r.subject, existing);
    }

    for (const [subject, subjectRecords] of bySubject) {
      if (subjectRecords.length < 2) continue;

      const earlier = subjectRecords[0];
      const latest = subjectRecords[subjectRecords.length - 1];

      // Check grade-based decline
      if (earlier.grade && latest.grade) {
        const earlierVal = gradeScale[earlier.grade] ?? 0;
        const latestVal = gradeScale[latest.grade] ?? 0;
        if (earlierVal > 0 && latestVal > 0 && earlierVal - latestVal >= 2) {
          totalDrop += earlierVal - latestVal;
          subjectsDeclined++;
          evidence.push(
            `${subject}: dropped from ${earlier.grade} to ${latest.grade}`
          );
        }
      }

      // Check percentage-based decline
      if (
        earlier.markAchieved !== undefined &&
        earlier.markTotal &&
        latest.markAchieved !== undefined &&
        latest.markTotal
      ) {
        const earlierPct = earlier.markAchieved / earlier.markTotal;
        const latestPct = latest.markAchieved / latest.markTotal;
        if (earlierPct - latestPct >= 0.15) {
          evidence.push(
            `${subject}: score dropped from ${(earlierPct * 100).toFixed(0)}% to ${(latestPct * 100).toFixed(0)}%`
          );
          subjectsDeclined++;
        }
      }

      // Check if below target
      if (latest.grade && latest.targetGrade) {
        const latestVal = gradeScale[latest.grade] ?? 0;
        const targetVal = gradeScale[latest.targetGrade] ?? 0;
        if (targetVal > 0 && latestVal > 0 && targetVal - latestVal >= 2) {
          evidence.push(
            `${subject}: current ${latest.grade} is ${targetVal - latestVal} grades below target ${latest.targetGrade}`
          );
        }
      }
    }

    if (evidence.length === 0) return null;

    const score = Math.min(25, subjectsDeclined * 8 + totalDrop * 2);

    return {
      category: "academic-decline",
      score,
      description: `Academic performance declining across ${subjectsDeclined} subject(s)`,
      evidence,
      windowDays: 90,
    };
  }

  private detectAttendancePatterns(
    records: AttendanceRecord[],
    referenceDate: string
  ): RiskSignal | null {
    const windowStart = this.daysAgo(referenceDate, 60);
    const recent = records.filter(
      (r) => r.date >= windowStart && r.date <= referenceDate
    );

    if (recent.length === 0) return null;

    const absences = recent.filter(
      (r) =>
        r.status === "absent-unauthorised" ||
        r.status === "absent-authorised" ||
        r.status === "late"
    );

    if (absences.length < 3) return null;

    // Check for day-of-week patterns
    const dayCount = new Map<number, number>();
    for (const a of absences) {
      const day = new Date(a.date).getDay();
      dayCount.set(day, (dayCount.get(day) ?? 0) + 1);
    }

    const evidence: string[] = [];
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

    for (const [day, count] of dayCount) {
      if (count >= 3) {
        evidence.push(
          `Absent/late ${count} times on ${dayNames[day]}s in the last 60 days`
        );
      }
    }

    // Check for Monday/Friday patterns (often indicates reluctance to attend)
    const mondayFridayAbsences = absences.filter((a) => {
      const day = new Date(a.date).getDay();
      return day === 1 || day === 5;
    });

    if (mondayFridayAbsences.length >= 4) {
      evidence.push(
        `${mondayFridayAbsences.length} absences on Mondays/Fridays — possible school avoidance pattern`
      );
    }

    if (evidence.length === 0) return null;

    return {
      category: "attendance-pattern",
      score: Math.min(15, evidence.length * 5),
      description: "Recurring absence pattern detected",
      evidence,
      windowDays: 60,
    };
  }

  private detectIsolation(
    marks: BehaviourMark[],
    referenceDate: string
  ): RiskSignal | null {
    const recentWindow = this.daysAgo(referenceDate, 30);
    const priorWindow = this.daysAgo(referenceDate, 90);

    const recentPositive = marks.filter(
      (m) =>
        m.type === "positive" &&
        m.date >= recentWindow &&
        m.date <= referenceDate
    );
    const priorPositive = marks.filter(
      (m) =>
        m.type === "positive" &&
        m.date >= priorWindow &&
        m.date < recentWindow
    );

    if (priorPositive.length < 3) return null; // not enough data

    const priorRate = priorPositive.length / 2; // per month (2 months)
    const recentRate = recentPositive.length; // 1 month

    if (priorRate > 0 && recentRate / priorRate < 0.3) {
      return {
        category: "isolation",
        score: 15,
        description: `Positive engagement has dropped significantly: ${recentPositive.length} positive marks in last 30 days vs ${priorPositive.length} in prior 60 days`,
        evidence: [
          `Positive marks fell from ~${priorRate.toFixed(1)}/month to ${recentRate}/month`,
          "This may indicate social withdrawal or disengagement",
        ],
        windowDays: 30,
      };
    }

    return null;
  }

  private detectSuddenChange(
    marks: BehaviourMark[],
    attendance: AttendanceRecord[],
    referenceDate: string
  ): RiskSignal | null {
    const last7 = this.daysAgo(referenceDate, 7);
    const prior7 = this.daysAgo(referenceDate, 14);

    // Sudden spike in negative behaviour
    const recentNegative = marks.filter(
      (m) => m.type === "negative" && m.date >= last7 && m.date <= referenceDate
    );
    const priorNegative = marks.filter(
      (m) => m.type === "negative" && m.date >= prior7 && m.date < last7
    );

    if (recentNegative.length >= 4 && priorNegative.length <= 1) {
      return {
        category: "sudden-change",
        score: 20,
        description: `Sudden spike: ${recentNegative.length} negative behaviour marks in the last 7 days (vs ${priorNegative.length} in the week before)`,
        evidence: [
          `${recentNegative.length} incidents in 7 days — this is a sudden change requiring immediate attention`,
          `Categories: ${[...new Set(recentNegative.map((m) => m.category))].join(", ")}`,
        ],
        windowDays: 7,
      };
    }

    // Sudden absence streak
    const recentAbsences = attendance.filter(
      (a) =>
        a.date >= last7 &&
        a.date <= referenceDate &&
        (a.status === "absent-unauthorised" || a.status === "absent-authorised")
    );

    if (recentAbsences.length >= 4) {
      return {
        category: "sudden-change",
        score: 20,
        description: `Student has been absent ${recentAbsences.length} sessions in the last 7 days`,
        evidence: [
          `${recentAbsences.length} absences in a single week — investigate immediately`,
        ],
        windowDays: 7,
      };
    }

    return null;
  }

  private detectCrossDomainPattern(
    marks: BehaviourMark[],
    attendance: AttendanceRecord[],
    academics: AcademicRecord[],
    referenceDate: string
  ): RiskSignal | null {
    const windowStart = this.daysAgo(referenceDate, 30);

    // Count mild signals that individually might not trigger alerts
    let mildSignals = 0;
    const evidence: string[] = [];

    // Mild attendance concern (< 95% but >= 90%)
    const recentAttendance = attendance.filter(
      (r) => r.date >= windowStart && r.date <= referenceDate
    );
    const rate = this.attendanceRate(recentAttendance);
    if (rate < 0.95 && rate >= 0.85) {
      mildSignals++;
      evidence.push(`Attendance at ${(rate * 100).toFixed(1)}% (below 95%)`);
    }

    // Some negative behaviour (2-4 marks in 30 days)
    const negativeMarks = marks.filter(
      (m) =>
        m.type === "negative" &&
        m.date >= windowStart &&
        m.date <= referenceDate
    );
    if (negativeMarks.length >= 2 && negativeMarks.length <= 5) {
      mildSignals++;
      evidence.push(`${negativeMarks.length} negative behaviour marks in 30 days`);
    }

    // Mild academic concern
    const recentGrades = academics.filter((a) => a.date >= windowStart);
    const belowTarget = recentGrades.filter((a) => {
      if (!a.grade || !a.targetGrade) return false;
      const gradeScale: Record<string, number> = {
        "A*": 9, A: 8, B: 7, C: 6, D: 5, E: 4, F: 3, G: 2, U: 1,
        "9": 9, "8": 8, "7": 7, "6": 6, "5": 5, "4": 4, "3": 3, "2": 2, "1": 1,
      };
      return (gradeScale[a.targetGrade] ?? 0) - (gradeScale[a.grade] ?? 0) >= 1;
    });
    if (belowTarget.length >= 1) {
      mildSignals++;
      evidence.push(
        `Below target in ${belowTarget.length} subject(s): ${belowTarget.map((a) => a.subject).join(", ")}`
      );
    }

    // Cross-domain pattern: 3+ mild signals from different domains
    if (mildSignals >= 3) {
      return {
        category: "cross-domain",
        score: 20,
        description:
          "Multiple mild concerns across attendance, behaviour, and academics — individually minor, together they form a pattern",
        evidence,
        windowDays: 30,
      };
    }

    // Even 2 mild signals is worth flagging as low-level
    if (mildSignals >= 2) {
      return {
        category: "cross-domain",
        score: 10,
        description:
          "Concerns in multiple pastoral domains — below individual thresholds but worth monitoring",
        evidence,
        windowDays: 30,
      };
    }

    return null;
  }

  private computeTrajectory(
    marks: BehaviourMark[],
    attendance: AttendanceRecord[],
    referenceDate: string
  ): "improving" | "stable" | "declining" {
    const recent = this.daysAgo(referenceDate, 14);
    const prior = this.daysAgo(referenceDate, 42);

    // Compare negative behaviour rate
    const recentNeg = marks.filter(
      (m) => m.type === "negative" && m.date >= recent && m.date <= referenceDate
    ).length;
    const priorNeg = marks.filter(
      (m) => m.type === "negative" && m.date >= prior && m.date < recent
    ).length;
    const priorNegRate = priorNeg / 4; // 4 weeks
    const recentNegRate = recentNeg / 2; // 2 weeks

    // Compare attendance rate
    const recentAtt = attendance.filter(
      (r) => r.date >= recent && r.date <= referenceDate
    );
    const priorAtt = attendance.filter(
      (r) => r.date >= prior && r.date < recent
    );
    const recentAttRate = this.attendanceRate(recentAtt);
    const priorAttRate = this.attendanceRate(priorAtt);

    let improvingSignals = 0;
    let decliningSignals = 0;

    if (recentNegRate < priorNegRate * 0.7) improvingSignals++;
    if (recentNegRate > priorNegRate * 1.5) decliningSignals++;
    if (recentAttRate > priorAttRate + 0.05) improvingSignals++;
    if (recentAttRate < priorAttRate - 0.05) decliningSignals++;

    if (improvingSignals > decliningSignals) return "improving";
    if (decliningSignals > improvingSignals) return "declining";
    return "stable";
  }

  // --- Utility methods ---

  private attendanceRate(records: AttendanceRecord[]): number {
    if (records.length === 0) return 1;
    const present = records.filter((r) => r.status === "present").length;
    return present / records.length;
  }

  private daysAgo(referenceDate: string, days: number): string {
    const date = new Date(referenceDate);
    date.setDate(date.getDate() - days);
    return date.toISOString().slice(0, 10);
  }
}
