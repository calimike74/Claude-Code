import Anthropic from "@anthropic-ai/sdk";
import {
  PaperMarkScheme,
  PaperMarkSchemeSchema,
} from "../models/mark-scheme.js";

const MARK_SCHEME_EXTRACTION_PROMPT = `You are an expert at parsing exam mark schemes from UK exam boards. Given the raw text of a mark scheme, extract structured marking data.

Return a JSON object with this exact structure:
{
  "id": "<specId>-ms-<session-year>",
  "specId": "the spec this mark scheme belongs to",
  "session": "June 2023",
  "year": 2023,
  "questions": [
    {
      "questionNumber": "1a",
      "topicIds": ["1.1"],
      "assessmentObjectives": ["AO1"],
      "maxMarks": 6,
      "markingType": "point-based" | "levels-based" | "holistic",
      "pointBasedMarks": [
        {"description": "marking point", "marks": 1, "assessmentObjective": "AO1"}
      ],
      "bandDescriptors": [
        {
          "band": 3,
          "markRange": {"min": 7, "max": 9},
          "descriptor": "band descriptor text",
          "criteria": []
        }
      ],
      "indicativeContent": ["expected content points"],
      "commonAcceptableAnswers": ["alternative phrasings that earn credit"],
      "commandWord": "evaluate"
    }
  ]
}

IMPORTANT:
- Identify whether each question uses point-based or levels-based marking.
- For point-based, list every individual marking point.
- For levels-based, capture every band descriptor completely.
- Note the command word for each question.
- Capture ALL indicative content.`;

export class MarkSchemeParser {
  private client: Anthropic;

  constructor(client: Anthropic) {
    this.client = client;
  }

  async parse(rawText: string, specId: string): Promise<PaperMarkScheme> {
    const response = await this.client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 8192,
      messages: [
        {
          role: "user",
          content: `${MARK_SCHEME_EXTRACTION_PROMPT}\n\nThe spec ID is: ${specId}\n\n--- MARK SCHEME ---\n\n${rawText}`,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== "text") {
      throw new Error("Unexpected response type from mark scheme extraction");
    }

    const jsonMatch = content.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("No JSON object found in extraction response");
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return PaperMarkSchemeSchema.parse(parsed);
  }

  fromStructured(data: unknown): PaperMarkScheme {
    return PaperMarkSchemeSchema.parse(data);
  }

  /**
   * Compute the command-word distribution across a mark scheme.
   * Reveals which cognitive skills the exam actually rewards.
   */
  computeCommandWordProfile(
    markScheme: PaperMarkScheme
  ): Map<string, { count: number; totalMarks: number }> {
    const profile = new Map<string, { count: number; totalMarks: number }>();

    for (const q of markScheme.questions) {
      const word = q.commandWord ?? "unspecified";
      const existing = profile.get(word) ?? { count: 0, totalMarks: 0 };
      existing.count++;
      existing.totalMarks += q.maxMarks;
      profile.set(word, existing);
    }

    return profile;
  }

  /**
   * Identify questions that use levels-based marking — these are
   * typically the ones where students lose the most marks.
   */
  findLevelsBasedQuestions(markScheme: PaperMarkScheme) {
    return markScheme.questions.filter((q) => q.markingType === "levels-based");
  }
}
