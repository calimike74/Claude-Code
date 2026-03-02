import { ExamSpec } from "../models/spec.js";
import { ExaminerReport } from "../models/examiner-report.js";
import { GradeBoundarySet, GradeBoundaryTrend } from "../models/grade-boundary.js";
import { PaperMarkScheme } from "../models/mark-scheme.js";
import { SchemeOfWork, TopicAllocation } from "../models/scheme-of-work.js";

/**
 * A topic-level insight that merges data from all sources.
 */
export interface TopicInsight {
  topicId: string;
  topicTitle: string;
  contentArea: string;
  assessmentObjectives: string[];

  /** Weighted weakness score across all examiner reports (higher = worse) */
  weaknessScore: number;

  /** Average facility rate across all exam sittings where this topic appeared */
  averageFacilityRate: number | null;

  /** Number of marks this topic carries across all papers analyzed */
  totalMarksAcrossPapers: number;

  /** Percentage of total marks across all papers */
  markWeighting: number;

  /** Recurring errors from examiner reports */
  recurringErrors: string[];

  /** Direct examiner advice related to this topic */
  examinerAdvice: string[];

  /** How many lessons the current scheme of work gives this topic */
  allocatedLessons: number;

  /** Expected lesson allocation based on mark weighting alone */
  expectedLessonsByMarkWeight: number;

  /** Expected lesson allocation incorporating weakness data */
  recommendedLessons: number;

  /** The gap: positive means under-allocated, negative means over-allocated */
  allocationGap: number;

  /** Command words that appear when this topic is assessed */
  commandWordsUsed: string[];
}

/**
 * The cross-referencing engine. This is where the unique value lies —
 * combining spec structure, historical performance data, mark allocations,
 * and teaching plans to find curriculum gaps.
 */
export class CrossReferenceEngine {
  constructor(
    private spec: ExamSpec,
    private reports: ExaminerReport[],
    private gradeBoundaries: GradeBoundarySet[],
    private markSchemes: PaperMarkScheme[],
    private schemeOfWork: SchemeOfWork | null = null
  ) {}

  /**
   * Produce a full set of topic-level insights by merging all data sources.
   */
  analyze(): TopicInsight[] {
    const insights: TopicInsight[] = [];
    const totalLessons = this.schemeOfWork?.lessons.length ?? 0;

    // Compute total marks across all mark schemes
    let grandTotalMarks = 0;
    for (const ms of this.markSchemes) {
      for (const q of ms.questions) {
        grandTotalMarks += q.maxMarks;
      }
    }

    for (const area of this.spec.contentAreas) {
      for (const topic of area.topics) {
        const insight = this.analyzeOneTopic(
          topic.id,
          topic.title,
          area.title,
          topic.assessmentObjectives,
          totalLessons,
          grandTotalMarks
        );
        insights.push(insight);
      }
    }

    // Sort by allocation gap descending (most under-served first)
    insights.sort((a, b) => b.allocationGap - a.allocationGap);

    return insights;
  }

  private analyzeOneTopic(
    topicId: string,
    topicTitle: string,
    contentArea: string,
    aoIds: string[],
    totalLessons: number,
    grandTotalMarks: number
  ): TopicInsight {
    // --- Weakness data from examiner reports ---
    let weaknessScore = 0;
    const recurringErrors: string[] = [];
    const examinerAdvice: string[] = [];
    const facilityRates: number[] = [];

    for (const report of this.reports) {
      for (const qp of report.questionPerformances) {
        if (!qp.topicIds.includes(topicId)) continue;

        weaknessScore +=
          qp.weaknessesNoted.length + qp.commonErrors.length;
        if (qp.facilityRate !== undefined && qp.facilityRate !== null) {
          weaknessScore += Math.max(0, 0.5 - qp.facilityRate) * 10;
          facilityRates.push(qp.facilityRate);
        }

        recurringErrors.push(...qp.commonErrors);
        // Deduplicate later
      }

      for (const advice of report.adviceToTeachers) {
        // Heuristic: include advice if it seems related to this topic
        // (In a production system, use embeddings for semantic matching)
        const topicWords = topicTitle.toLowerCase().split(/\s+/);
        const adviceLower = advice.toLowerCase();
        if (topicWords.some((word) => word.length > 3 && adviceLower.includes(word))) {
          examinerAdvice.push(advice);
        }
      }
    }

    const averageFacilityRate =
      facilityRates.length > 0
        ? facilityRates.reduce((a, b) => a + b, 0) / facilityRates.length
        : null;

    // --- Mark weighting from mark schemes ---
    let totalMarksForTopic = 0;
    const commandWordsUsed = new Set<string>();

    for (const ms of this.markSchemes) {
      for (const q of ms.questions) {
        if (q.topicIds.includes(topicId)) {
          totalMarksForTopic += q.maxMarks;
          if (q.commandWord) {
            commandWordsUsed.add(q.commandWord);
          }
        }
      }
    }

    const markWeighting =
      grandTotalMarks > 0 ? totalMarksForTopic / grandTotalMarks : 0;

    // --- Current allocation from scheme of work ---
    let allocatedLessons = 0;
    if (this.schemeOfWork) {
      for (const lesson of this.schemeOfWork.lessons) {
        if (lesson.topicIds.includes(topicId)) {
          allocatedLessons++;
        }
      }
    }

    // --- Expected allocation by mark weight alone ---
    const expectedLessonsByMarkWeight =
      totalLessons > 0
        ? Math.round(markWeighting * totalLessons * 10) / 10
        : 0;

    // --- Recommended lessons incorporating weakness data ---
    // Weakness multiplier: if students consistently struggle, allocate more time
    const weaknessMultiplier = 1 + Math.min(weaknessScore / 20, 1.0);
    // Low facility rate multiplier
    const facilityMultiplier =
      averageFacilityRate !== null
        ? 1 + Math.max(0, 0.6 - averageFacilityRate)
        : 1;

    const recommendedLessons =
      totalLessons > 0
        ? Math.round(
            expectedLessonsByMarkWeight *
              weaknessMultiplier *
              facilityMultiplier *
              10
          ) / 10
        : 0;

    const allocationGap = recommendedLessons - allocatedLessons;

    return {
      topicId,
      topicTitle,
      contentArea,
      assessmentObjectives: aoIds,
      weaknessScore: Math.round(weaknessScore * 100) / 100,
      averageFacilityRate:
        averageFacilityRate !== null
          ? Math.round(averageFacilityRate * 1000) / 1000
          : null,
      totalMarksAcrossPapers: totalMarksForTopic,
      markWeighting: Math.round(markWeighting * 1000) / 1000,
      recurringErrors: [...new Set(recurringErrors)],
      examinerAdvice: [...new Set(examinerAdvice)],
      allocatedLessons,
      expectedLessonsByMarkWeight,
      recommendedLessons,
      allocationGap: Math.round(allocationGap * 10) / 10,
      commandWordsUsed: [...commandWordsUsed],
    };
  }

  /**
   * Compute the current topic allocation from the scheme of work.
   */
  computeCurrentAllocation(): TopicAllocation[] {
    if (!this.schemeOfWork) return [];

    const allocations = new Map<
      string,
      { topicId: string; topicTitle: string; lessons: number; minutes: number }
    >();

    const totalLessons = this.schemeOfWork.lessons.length;

    for (const lesson of this.schemeOfWork.lessons) {
      for (const topicId of lesson.topicIds) {
        const existing = allocations.get(topicId) ?? {
          topicId,
          topicTitle: this.findTopicTitle(topicId),
          lessons: 0,
          minutes: 0,
        };
        existing.lessons++;
        existing.minutes += lesson.durationMinutes;
        allocations.set(topicId, existing);
      }
    }

    return [...allocations.values()].map((a) => ({
      topicId: a.topicId,
      topicTitle: a.topicTitle,
      allocatedLessons: a.lessons,
      allocatedMinutes: a.minutes,
      percentageOfCourse:
        totalLessons > 0
          ? Math.round((a.lessons / totalLessons) * 1000) / 10
          : 0,
    }));
  }

  private findTopicTitle(topicId: string): string {
    for (const area of this.spec.contentAreas) {
      for (const topic of area.topics) {
        if (topic.id === topicId) return topic.title;
      }
    }
    return topicId;
  }
}
