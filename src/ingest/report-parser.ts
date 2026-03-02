import Anthropic from "@anthropic-ai/sdk";
import {
  ExaminerReport,
  ExaminerReportSchema,
  QuestionPerformance,
} from "../models/examiner-report.js";

const REPORT_EXTRACTION_PROMPT = `You are an expert at parsing examiner reports from UK exam boards. Given the raw text of an examiner report, extract structured performance data.

Return a JSON object with this exact structure:
{
  "id": "<specId>-report-<session-year>",
  "specId": "the spec this report belongs to",
  "session": "June 2023",
  "year": 2023,
  "candidateCount": <number or null>,
  "overallCommentary": "the general overview text",
  "questionPerformances": [
    {
      "questionNumber": "1a",
      "topicIds": ["1.1", "1.2"],
      "assessmentObjectives": ["AO1"],
      "maxMarks": 6,
      "meanMark": 3.2,
      "facilityRate": 0.45,
      "commonErrors": ["specific error pattern"],
      "examinerCommentary": "what the examiner said about this question",
      "strengthsNoted": ["what candidates did well"],
      "weaknessesNoted": ["where candidates struggled"]
    }
  ],
  "recurringThemes": ["themes that appear across multiple questions"],
  "adviceToTeachers": ["explicit advice from the report"]
}

IMPORTANT:
- Map each question to spec topic IDs where possible.
- Capture ALL specific errors, not just general statements.
- Distinguish between strengths and weaknesses clearly.
- If facility rates or mean marks aren't given explicitly, estimate from the commentary (e.g. "most candidates scored well" → facilityRate: 0.7+).
- Extract every piece of direct advice to centres/teachers.`;

export class ReportParser {
  private client: Anthropic;

  constructor(client: Anthropic) {
    this.client = client;
  }

  /**
   * Parse a raw examiner report into structured data.
   */
  async parse(rawText: string, specId: string): Promise<ExaminerReport> {
    const response = await this.client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 8192,
      messages: [
        {
          role: "user",
          content: `${REPORT_EXTRACTION_PROMPT}\n\nThe spec ID is: ${specId}\n\n--- EXAMINER REPORT ---\n\n${rawText}`,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== "text") {
      throw new Error("Unexpected response type from report extraction");
    }

    const jsonMatch = content.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("No JSON object found in extraction response");
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return ExaminerReportSchema.parse(parsed);
  }

  /**
   * Build a report from pre-structured data.
   */
  fromStructured(data: unknown): ExaminerReport {
    return ExaminerReportSchema.parse(data);
  }

  /**
   * Compute per-topic weakness scores from a single report.
   * Higher score = worse performance on that topic.
   */
  computeTopicWeaknesses(
    report: ExaminerReport
  ): Map<string, { score: number; evidence: string[] }> {
    const weaknesses = new Map<
      string,
      { score: number; evidence: string[] }
    >();

    for (const qp of report.questionPerformances) {
      const weaknessSignals =
        qp.weaknessesNoted.length + qp.commonErrors.length;
      const facilityPenalty = qp.facilityRate
        ? Math.max(0, 0.5 - qp.facilityRate) * 10
        : 0;
      const score = weaknessSignals + facilityPenalty;

      for (const topicId of qp.topicIds) {
        const existing = weaknesses.get(topicId) ?? {
          score: 0,
          evidence: [],
        };
        existing.score += score;
        existing.evidence.push(
          ...qp.weaknessesNoted,
          ...qp.commonErrors.map((e) => `Common error: ${e}`)
        );
        weaknesses.set(topicId, existing);
      }
    }

    return weaknesses;
  }
}
