import Anthropic from "@anthropic-ai/sdk";
import {
  ExamSpec,
  ExamSpecSchema,
  ContentArea,
  AssessmentObjective,
} from "../models/spec.js";

const SPEC_EXTRACTION_PROMPT = `You are an expert at parsing exam board specifications. Given the raw text of an exam specification document, extract the structured data.

Return a JSON object with this exact structure:
{
  "id": "<board>-<subject>-<component>-<year>",
  "board": "the exam board name",
  "qualification": "A Level / GCSE / etc",
  "subject": "the subject name",
  "component": "the component name and number",
  "year": "spec publication year",
  "totalMarks": <number>,
  "duration": "exam duration string",
  "assessmentObjectives": [
    {
      "id": "AO1",
      "description": "description text",
      "weightingPercent": <number>
    }
  ],
  "contentAreas": [
    {
      "id": "area-1",
      "title": "area title",
      "description": "area description",
      "topics": [
        {
          "id": "1.1",
          "title": "topic title",
          "description": "what students need to know/do",
          "assessmentObjectives": ["AO1", "AO2"],
          "keywords": ["key", "terms"]
        }
      ]
    }
  ],
  "commandWords": {
    "evaluate": "definition from spec",
    "analyse": "definition from spec"
  }
}

Be thorough — capture every topic and sub-topic. Preserve the spec's own numbering scheme for topic IDs. Extract all command word definitions if present.`;

export class SpecParser {
  private client: Anthropic;

  constructor(client: Anthropic) {
    this.client = client;
  }

  /**
   * Parse a raw specification document into structured ExamSpec.
   * Uses Claude to extract structured content from the document text.
   */
  async parse(rawText: string): Promise<ExamSpec> {
    const response = await this.client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 8192,
      messages: [
        {
          role: "user",
          content: `${SPEC_EXTRACTION_PROMPT}\n\n--- SPECIFICATION DOCUMENT ---\n\n${rawText}`,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== "text") {
      throw new Error("Unexpected response type from spec extraction");
    }

    const jsonMatch = content.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("No JSON object found in extraction response");
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return ExamSpecSchema.parse(parsed);
  }

  /**
   * Build a spec from pre-structured data (e.g. from a JSON file
   * or programmatic construction). Validates against the schema.
   */
  fromStructured(data: unknown): ExamSpec {
    return ExamSpecSchema.parse(data);
  }

  /**
   * Extract just the topic hierarchy from a spec for quick reference.
   */
  extractTopicIndex(
    spec: ExamSpec
  ): Array<{ id: string; title: string; area: string; aoIds: string[] }> {
    const index: Array<{
      id: string;
      title: string;
      area: string;
      aoIds: string[];
    }> = [];

    for (const area of spec.contentAreas) {
      for (const topic of area.topics) {
        index.push({
          id: topic.id,
          title: topic.title,
          area: area.title,
          aoIds: topic.assessmentObjectives,
        });
      }
    }

    return index;
  }

  /**
   * Compute AO coverage across the spec — which content areas
   * map to which assessment objectives and at what density.
   */
  computeAOCoverage(
    spec: ExamSpec
  ): Map<string, { topicCount: number; areas: string[] }> {
    const coverage = new Map<string, { topicCount: number; areas: Set<string> }>();

    for (const ao of spec.assessmentObjectives) {
      coverage.set(ao.id, { topicCount: 0, areas: new Set() });
    }

    for (const area of spec.contentAreas) {
      for (const topic of area.topics) {
        for (const aoId of topic.assessmentObjectives) {
          const entry = coverage.get(aoId);
          if (entry) {
            entry.topicCount++;
            entry.areas.add(area.title);
          }
        }
      }
    }

    // Convert Sets to arrays for the return type
    const result = new Map<string, { topicCount: number; areas: string[] }>();
    for (const [key, value] of coverage) {
      result.set(key, { topicCount: value.topicCount, areas: [...value.areas] });
    }
    return result;
  }
}
