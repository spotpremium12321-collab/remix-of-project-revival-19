import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildRequest, highlightCoverage, extractVoiceLines, applyVoiceLines, acceptVoiceLine } from "./study.server";

const focusBody = `<ul>
  <li><mark data-color="yellow">Cell membranes</mark> regulate <mark data-color="yellow">transport</mark> while <mark data-color="yellow">selective permeability</mark> controls movement.</li>
  <li><mark data-color="yellow">Passive transport</mark> needs <mark data-color="yellow">no energy</mark> and <mark data-color="yellow">diffusion</mark> follows a gradient.</li>
  <li><mark data-color="yellow">Active transport</mark> uses <mark data-color="yellow">energy</mark> when <mark data-color="yellow">protein pumps</mark> move particles.</li>
</ul>`;

const section = (icon: string) => ({
  heading: "Membrane transport",
  body: focusBody,
  icon,
  interaction: "By identifying the parts involved in transport, you are able to determine how each part contributes to movement.",
  page: 1,
  x: 10,
  y: 10,
  w: 50,
  h: 20,
  added: false,
});

const icons = ["Big Idea", "Details", "Patterns", "Unanswered Questions", "Rules", "Trends"];
const validFocusNote = {
  question: "How do cells control movement across membranes?",
  highLevelQuestions: ["Why does transport matter?", "What patterns connect the methods?", "How might a cell respond to change?"],
  sections: icons.map(section),
  comments: icons.slice(0, 5).map((label) => ({ label, text: "Connect this detail to the essential question.", color: "blue" })),
  summary: [
    "Cells regulate materials through their membranes.",
    "Passive and active transport use different energy requirements.",
    "Proteins and concentration gradients affect particle movement.",
    "I learned that membrane structure supports transport.",
    "I also learned that transport methods maintain cell balance.",
  ],
};

const getSpec = (action: string) => {
  const spec = buildRequest(action, { subject: "Biology", topic: "Membranes" });
  if (!spec) throw new Error(`Missing ${action} specification`);
  return spec;
};

describe("Uploaded student writing reference", () => {
  it.each(["photo-markup", "focus-note", "trf"])("copies only the reference voice into every %s prose field", (action) => {
    const { prompt } = getSpec(action);
    expect(prompt).toContain("COPY THE WRITING STYLE ONLY");
    expect(prompt).toContain("student's own Tangent Lines and Slopes");
    expect(prompt).toContain("Never copy its calculus content");
    expect(prompt).toContain("EVERY prose field");
    expect(prompt).toContain("MAIN IDEA style");
    expect(prompt).toContain("Definition and comparison style");
    expect(prompt).toContain("Cause-and-effect style");
    expect(prompt).toContain("SUMMARY style");
  });

  it("applies the voice to all written TRF fields without changing equation rules", () => {
    const { prompt } = getSpec("trf");
    expect(prompt).toContain("initial, vocabulary, know, step descriptions, confusion, and tutorial");
    expect(prompt).toContain("preserving every required prefix, length limit, and equation format");
    expect(prompt).toContain("existing I know / I also know that prefixes and 2–5 word descriptions");
  });

  it.each(["detect", "photo-markup", "focus-note", "trf", "study", "rewrite"])("uses seventh-grade wording and the same sentence structures in %s", (action) => {
    const { prompt } = getSpec(action);
    expect(prompt).toContain("Write as a seventh-grade student across ALL generations");
    expect(prompt).toContain("Keep the student's exact sentence openings");
    expect(prompt).toContain("simple everyday words and short, direct explanations");
    expect(prompt).toContain("By evaluating [method], you are able to determine [result]");
    expect(prompt).toContain("Never copy its calculus content");
  });

  it.each(["photo-markup", "focus-note"])("writes %s notes like the one-sentence icons", (action) => {
    const { prompt } = getSpec(action);
    expect(prompt).toContain("WRITE NOTES LIKE THE ICONS");
    expect(prompt).toContain("one student note sentence of about 12–24 words");
    expect(prompt).toContain("Do not list worked answers, plugged-in numbers, or step-by-step results");
  });

  it.each(["detect", "trf", "study", "rewrite"])("does not add the note-only icon rule to %s", (action) => {
    expect(getSpec(action).prompt).not.toContain("WRITE NOTES LIKE THE ICONS");
  });

  it.each(["detect", "photo-markup", "focus-note", "trf", "study", "rewrite"])("puts simple words in full student sentences first in %s", (action) => {
    const { prompt } = getSpec(action);
    expect(prompt).toContain("SIMPLE IS KEY, BUT NOT CHOPPY: this beats every other style rule");
    expect(prompt).toContain("full student note sentences of about 12–24 words, not short choppy fact lines");
    expect(prompt).toContain("join any choppy fact line under about 10 words");
  });

  it.each(["Flashcards", "5-question quiz", "Tutorial practice", "Test study guide"])("keeps %s in its existing structure with seventh-grade wording", (type) => {
    const spec = buildRequest("study", { type, notes: [] });
    if (!spec) throw new Error("Missing study specification");
    expect(spec.prompt).toContain(`Create study material of type "${type}"`);
    expect(spec.prompt).toContain("Return exactly 5 items");
    expect(spec.prompt).toContain("Do not add note-only sections");
    expect(spec.prompt).toContain("seventh-grade voice");
  });

  it.each(["photo-markup", "focus-note", "trf"])("supplies the user's sentence progression and class shortcuts to %s", (action) => {
    const { prompt } = getSpec(action);
    expect(prompt).toContain("By evaluating [method], you are able to determine [result]");
    expect(prompt).toContain("Although this is the case, when [condition], you use [method]");
    expect(prompt).toContain("Every time we [action], we [next action] and then [result]");
    expect(prompt).toContain("horizontal tangent -> HT");
    expect(prompt).toContain("vertical tangent -> VT");
    expect(prompt).toContain("reaction -> rxn in chemistry");
    expect(prompt).toContain("Within the lesson, [main method or idea]");
    expect(prompt).toContain("How does utilizing [method] [effect]?");
  });
});

describe("Student-style science notes", () => {
  const explanation = "An exothermic rxn has products w/ lower potential energy than reactants, as energy is released from the rxn and its enthalpy value is negative.";

  it.each(["focus-note", "photo-markup"])("accepts accurate science terms and student abbreviations in a single %s icon sentence", (action) => {
    const spec = getSpec(action);
    if (!spec.strict) throw new Error("Missing strict note schema");
    const input = {
      ...validFocusNote,
      sections: validFocusNote.sections.map((part) => ({ ...part, interaction: explanation })),
      ...(action === "photo-markup" ? {
        comments: validFocusNote.comments.slice(0, 4),
        lessonNotes: Array.from({ length: 4 }, () => ({
          heading: "Reaction energy",
          body: "<ul><li>An <mark>exothermic rxn</mark> releases <mark>energy</mark> to the <mark>surroundings</mark>.</li><li>Its <mark>products</mark> have <mark>lower potential energy</mark> than <mark>reactants</mark>.</li><li>A <mark>transition state</mark> is the <mark>energy hump</mark> between <mark>them</mark>.</li></ul>",
        })),
      } : {}),
    };
    const parsed = spec.strict.parse(input) as typeof validFocusNote;
    expect(parsed.sections[0]?.interaction).toBe(explanation);
    expect(spec.strict.safeParse({ ...input, sections: input.sections.map((part) => ({ ...part, interaction: explanation + " The transition state is an energy hump." })) }).success).toBe(false);
  });

  it("preserves scientific terms and note abbreviations in TRF definitions and knowledge", () => {
    const spec = getSpec("trf");
    const input = {
      ...validTRF,
      vocabulary: ["Enthalpy: energy released or absorbed by a rxn.", "Transition state: the energy hump between reactants and products."],
      know: ["I know an exothermic rxn releases energy.", "I also know that products w/ lower potential energy have less energy than reactants."],
    };
    const parsed = spec.schema.parse(input) as typeof validTRF;
    expect(parsed.vocabulary).toEqual(input.vocabulary);
    expect(parsed.know).toEqual(input.know);
  });
});

describe("Focus Note generation rules", () => {
  it("allows four to six allowed Depth & Complexity icon sections", () => {
    const spec = getSpec("focus-note");
    expect(spec.schema.safeParse(validFocusNote).success).toBe(true);
    expect(spec.schema.safeParse({ ...validFocusNote, sections: validFocusNote.sections.slice(0, 4) }).success).toBe(true);
    expect(spec.schema.safeParse({ ...validFocusNote, sections: validFocusNote.sections.slice(0, 3) }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validFocusNote, sections: [...validFocusNote.sections, section("Ethics")] }).success).toBe(false);
  });

  it("rejects icons outside the six requested choices", () => {
    const spec = getSpec("focus-note");
    for (const icon of ["Language of the Discipline", "Ethics", "Multiple Perspectives", "Over Time", "Across Disciplines"]) {
      expect(spec.schema.safeParse({ ...validFocusNote, sections: [section(icon), ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    }
  });

  it("rejects repeated icons instead of counting them as different thinking tools", () => {
    const spec = getSpec("focus-note");
    const sections = validFocusNote.sections.map((item, index) => ({ ...item, icon: index === 1 ? "Big Idea" : item.icon }));
    expect(spec.schema.safeParse({ ...validFocusNote, sections }).success).toBe(false);
  });

  it("requires three to five bullets with at least three highlights per bullet after repair", () => {
    const spec = getSpec("focus-note");
    if (!spec.strict) throw new Error("Missing strict Focus Note specification");
    const oneHighlight = "<ul><li><mark>One phrase</mark> is highlighted but another is not.</li><li><mark>Two</mark> and <mark>three</mark>.</li><li><mark>Four</mark> and <mark>five</mark>.</li></ul>";
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [{ ...section("Big Idea"), body: oneHighlight }, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    const sixBullets = `<ul>${Array.from({ length: 6 }, () => "<li><mark>First phrase</mark> and <mark>second phrase</mark>.</li>").join("")}</ul>`;
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [{ ...section("Big Idea"), body: sixBullets }, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
  });

  it("repairs sparse highlights without changing the lesson wording", () => {
    const spec = getSpec("focus-note");
    if (!spec.strict || !spec.repair) throw new Error("Missing Focus Note repair");
    const sparse = "<ul><li><mark>Area</mark> depends on both side lengths.</li><li>The perimeter constraint gives y = 20 - x.</li><li>The derivative locates critical points.</li></ul>";
    const input = { ...validFocusNote, sections: [{ ...section("Big Idea"), body: sparse, interaction: "Details: The equation relates area to width while the constraint limits the possible side lengths." }, ...validFocusNote.sections.slice(1)] };
    const repaired = spec.repair(input) as typeof validFocusNote;
    const result = spec.strict.safeParse(repaired);
    expect(result.error?.issues).toBeUndefined();
    expect(result.success).toBe(true);
    expect(repaired.sections[0]?.body.replace(/<[^>]+>/g, "")).toContain("depends on both side lengths");
    expect(repaired.sections[0]?.body.match(/<mark\b/g)?.length).toBeGreaterThanOrEqual(3);
    expect(repaired.sections[0]?.interaction).toBe("The equation relates area to width while the constraint limits the possible side lengths.");
  });

  it("highlights most lesson content in every bullet, not just isolated terms", () => {
    const spec = getSpec("focus-note");
    const body = "<ul><li>Cells regulate movement across membranes through selective permeability and specialized transport proteins.</li><li>Passive transport follows concentration gradients without requiring additional cellular energy for movement.</li><li>Active transport requires energy to move particles against their concentration gradient.</li></ul>";
    const repaired = spec.repair?.({ ...validFocusNote, sections: [{ ...section("Details"), body }] }) as typeof validFocusNote;
    const result = repaired.sections[0]?.body ?? "";
    for (const bullet of result.match(/<li>[\s\S]*?<\/li>/g) ?? []) expect(highlightCoverage(bullet)).toBeGreaterThanOrEqual(0.7);
    expect(result.replace(/<[^>]+>/g, "")).toBe(body.replace(/<[^>]+>/g, ""));
  });

  it("requires exactly one direct lesson sentence for every Focus Note icon", () => {
    const spec = getSpec("focus-note");
    if (!spec.strict) throw new Error("Missing strict Focus Note specification");
    const tooLong = { ...section("Big Idea"), interaction: "One sentence. Two sentences. Three sentences." };
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [tooLong, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    const tooShort = { ...section("Big Idea"), interaction: "The graph repeats across each interval" };
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [tooShort, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    const twoSentences = { ...section("Big Idea"), interaction: "The graph repeats across each interval. Its slope changes." };
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [twoSentences, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    expect(spec.strict.safeParse(validFocusNote).success).toBe(true);
    const generic = { ...section("Details"), interaction: "Patterns reveals how the graph repeats." };
    expect(spec.strict.safeParse({ ...validFocusNote, sections: [validFocusNote.sections[0], generic, ...validFocusNote.sections.slice(2)] }).success).toBe(false);
  });

  it("rejects malformed number-word equations in lesson prose", () => {
    const spec = getSpec("focus-note");
    const malformed = { ...section("Big Idea"), interaction: "The equation equals 1twox - 33." };
    expect(spec.schema.safeParse({ ...validFocusNote, sections: [malformed, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
    const misspelled = { ...section("Big Idea"), interaction: "The example uses 1five x squard + four x." };
    expect(spec.schema.safeParse({ ...validFocusNote, sections: [misspelled, ...validFocusNote.sections.slice(1)] }).success).toBe(false);
  });

  it("requires all three higher-level connecting questions", () => {
    const spec = getSpec("focus-note");
    expect(spec.schema.safeParse({ ...validFocusNote, highLevelQuestions: ["Only one question?"] }).success).toBe(false);
  });

  it("requires five summary sentences with the requested final prefixes", () => {
    const spec = getSpec("focus-note");
    expect(spec.schema.safeParse({ ...validFocusNote, summary: ["One.", "Two."] }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validFocusNote, summary: validFocusNote.summary.map((line, index) => index === 3 ? "I can explain transport." : line) }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validFocusNote, summary: validFocusNote.summary.map((line, index) => index === 4 ? "I understand gradients." : line) }).success).toBe(false);
  });

  it("omits an applying-learning activity from generated output", () => {
    const spec = getSpec("focus-note");
    const parsed = spec.schema.parse({ ...validFocusNote, application: "Complete an extra activity." }) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty("application");
  });
});

describe("Photo Focus Note rules", () => {
  const spec = getSpec("photo-markup");
  if (!spec.strict) throw new Error("Missing strict Photo Focus Note specification");
  const strict = spec.strict;
  const lessonNote = {
    heading: "Ionic lattice",
    body: "<ul><li><mark>Alternating ions</mark> form a <mark>grid</mark> in the <mark>lattice</mark>.</li><li><mark>Opposite charges</mark> attract <mark>neighboring</mark> <mark>ions</mark>.</li><li>This <mark>structure</mark> explains the <mark>lesson</mark> <mark>example</mark>.</li></ul>",
  };
  const photo = {
    ...validFocusNote,
    comments: validFocusNote.comments.slice(0, 4),
    lessonNotes: Array.from({ length: 4 }, () => lessonNote),
  };

  it("allows four to six distinct icons", () => {
    expect(strict.safeParse(photo).success).toBe(true);
    expect(strict.safeParse({ ...photo, sections: photo.sections.slice(0, 4) }).success).toBe(true);
    expect(strict.safeParse({ ...photo, sections: photo.sections.slice(0, 3) }).success).toBe(false);
    expect(strict.safeParse({ ...photo, sections: [...photo.sections, section("Details")] }).success).toBe(false);
  });

  it("requires exactly one sentence per Photo Focus Note icon without truncating its explanation", () => {
    for (const interaction of ["The graph repeats", "The graph repeats. Its slope changes.", "The graph repeats. Its slope changes. Its values return."]) {
      expect(strict.safeParse({ ...photo, sections: [{ ...section("Patterns"), interaction }, ...photo.sections.slice(1)] }).success).toBe(false);
    }
    const interaction = "By using specialized membrane proteins that transport particles between regions with different concentrations while maintaining the cell's internal balance, you are able to determine how the observed transport methods connect to the energy requirements described in the lesson.";
    const input = { ...photo, sections: [{ ...section("Big Idea"), interaction }, ...photo.sections.slice(1)] };
    if (!spec.repair) throw new Error("Missing Photo Focus Note repair");
    const repaired = spec.repair(input) as typeof photo;
    expect(repaired.sections[0]?.interaction).toBe(interaction);
    expect(strict.safeParse(repaired).success).toBe(true);
  });

  it("requires exactly four separate numbered lesson notes", () => {
    expect(strict.safeParse({ ...photo, lessonNotes: photo.lessonNotes.slice(0, 3) }).success).toBe(false);
    expect(strict.safeParse({ ...photo, lessonNotes: [...photo.lessonNotes, lessonNote] }).success).toBe(false);
  });

  it("highlights most content in each Photo Focus Note lesson part with varied section colors", () => {
    const body = "Positive and negative ions alternate throughout the lattice structure. Opposite charges attract neighboring ions and keep the structure stable. The repeating arrangement explains the properties observed in ionic compounds.";
    const repaired = spec.repair?.({ ...photo, lessonNotes: photo.lessonNotes.map((part) => ({ ...part, body })) }) as typeof photo;
    for (const part of repaired.lessonNotes) {
      expect(highlightCoverage(part.body)).toBeGreaterThanOrEqual(0.7);
      expect(part.body.match(/<li>/g)).toHaveLength(3);
      expect(part.body.replace(/<\/li><li>/g, " ").replace(/<[^>]+>/g, "")).toBe(body);
    }
    expect(new Set(repaired.lessonNotes.map((part) => part.body.match(/data-color="([^"]+)"/)?.[1])).size).toBe(4);
    expect(strict.safeParse(repaired).success).toBe(true);
  });

  it("requires one-sentence highlighted bullets in every lesson note, like a Focus Note", () => {
    const paragraph = { heading: "Ionic lattice", body: "<mark>One</mark> <mark>idea</mark> <mark>is</mark> here. <mark>Another</mark> <mark>idea</mark> <mark>follows</mark>. <mark>A</mark> <mark>third</mark> <mark>idea</mark>." };
    expect(strict.safeParse({ ...photo, lessonNotes: [paragraph, ...photo.lessonNotes.slice(1)] }).success).toBe(false);
    const twoInOne = { heading: "Ionic lattice", body: "<ul><li><mark>One</mark> <mark>idea</mark> <mark>is</mark> here. Another follows.</li><li><mark>A</mark> <mark>b</mark> <mark>c</mark>.</li><li><mark>A</mark> <mark>b</mark> <mark>c</mark>.</li></ul>" };
    expect(strict.safeParse({ ...photo, lessonNotes: [twoInOne, ...photo.lessonNotes.slice(1)] }).success).toBe(false);
    const oneHighlight = { heading: "Ionic lattice", body: "<ul><li><mark>One idea</mark> is here.</li><li><mark>A</mark> <mark>b</mark> <mark>c</mark>.</li><li><mark>A</mark> <mark>b</mark> <mark>c</mark>.</li></ul>" };
    expect(strict.safeParse({ ...photo, lessonNotes: [oneHighlight, ...photo.lessonNotes.slice(1)] }).success).toBe(false);
  });

  it("requires three higher-level questions", () => {
    expect(strict.safeParse({ ...photo, highLevelQuestions: [] }).success).toBe(false);
  });

  it("requires the same five-sentence reflection structure", () => {
    expect(strict.safeParse({ ...photo, summary: photo.summary.slice(0, 4) }).success).toBe(false);
    expect(strict.safeParse({ ...photo, summary: photo.summary.map((line, index) => index === 4 ? "I understand the lattice." : line) }).success).toBe(false);
  });
});

const validTRF = {
  topic: "Optimization",
  initial: "Find the maximum area.",
  source: "Calculus note",
  question: "How do derivatives locate a maximum?",
  vocabulary: ["Derivative: instantaneous rate of change.", "Maximum: largest value in a domain."],
  know: ["I know that area depends on the side lengths.", "I also know that a derivative gives the slope."],
  steps: [
    { work: "$A=x(10-x)$", description: "Write area function" },
    { work: "$A'=10-2x$", description: "Differentiate both sides" },
    { work: "$10-2x=0$", description: "Solve for x" },
  ],
  confusion: "Review how to verify that the critical point is a maximum.",
  tutorial: "How can I verify a maximum using the second derivative?",
};

describe("TRF study draft rules", () => {
  const spec = getSpec("trf");

  it("sends a homogeneous knowledge array supported by Gemini", () => {
    const json = z.toJSONSchema(spec.schema, { target: "draft-7" });
    const knowledge = json.properties?.["know"];
    if (!knowledge || typeof knowledge === "boolean") throw new Error("Missing knowledge schema");
    expect(knowledge.items).toEqual({ type: "string", minLength: 1 });
    expect(knowledge.minItems).toBe(2);
    expect(knowledge.maxItems).toBe(2);
  });

  it("accepts a complete draft", () => {
    expect(spec.schema.safeParse(validTRF).success).toBe(true);
  });

  it("always requires a usable initial question", () => {
    expect(spec.schema.safeParse({ ...validTRF, initial: "[unclear]" }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validTRF, initial: "" }).success).toBe(false);
  });

  it("limits topic to one or two words", () => {
    expect(spec.schema.safeParse({ ...validTRF, topic: "Maximum Area" }).success).toBe(true);
    expect(spec.schema.safeParse({ ...validTRF, topic: "Finding Maximum Rectangle Area" }).success).toBe(false);
  });

  it("requires a note source", () => {
    expect(spec.schema.safeParse({ ...validTRF, source: "Calculus" }).success).toBe(false);
  });

  it("requires exactly two vocabulary definitions", () => {
    expect(spec.schema.safeParse({ ...validTRF, vocabulary: [validTRF.vocabulary[0]] }).success).toBe(false);
  });

  it("requires both requested knowledge prefixes", () => {
    expect(spec.schema.safeParse({ ...validTRF, know: ["Area is length times width.", validTRF.know[1]] }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validTRF, know: [validTRF.know[0], "I know the slope."] }).success).toBe(false);
  });

  it("requires exactly three steps of two to five words", () => {
    expect(spec.schema.safeParse({ ...validTRF, steps: validTRF.steps.slice(0, 2) }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validTRF, steps: [...validTRF.steps, validTRF.steps[0]] }).success).toBe(false);
    const oneWord = validTRF.steps.map((step) => ({ ...step, description: "Differentiate" }));
    const sixWords = validTRF.steps.map((step) => ({ ...step, description: "Now solve this equation for x" }));
    expect(spec.schema.safeParse({ ...validTRF, steps: oneWord }).success).toBe(false);
    expect(spec.schema.safeParse({ ...validTRF, steps: sixWords }).success).toBe(false);
  });

  it("requires short, reviewable work instead of unclear markers or overflowing environments", () => {
    const unclear = validTRF.steps.map((step) => ({ ...step, work: "[unclear]" }));
    expect(spec.schema.safeParse({ ...validTRF, steps: unclear }).success).toBe(false);
    const aligned = validTRF.steps.map((step) => ({ ...step, work: "$\\begin{aligned}20-2x&=0\\\\x&=10\\end{aligned}$" }));
    expect(spec.schema.safeParse({ ...validTRF, steps: aligned }).success).toBe(false);
    const long = validTRF.steps.map((step) => ({ ...step, work: `$${"x+".repeat(91)}x$` }));
    expect(spec.schema.safeParse({ ...validTRF, steps: long }).success).toBe(false);
  });

  it("does not return fabricated rubric scores or participation", () => {
    const parsed = spec.schema.parse({ ...validTRF, score: 50, participated: true });
    expect(parsed).not.toHaveProperty("score");
    expect(parsed).not.toHaveProperty("participated");
  });
});

describe("Student-voice rewrite pass", () => {
  const note = {
    question: "How do cells move things across the membrane?",
    sections: [{ heading: "Transport", body: '<ul><li><mark data-color="yellow">Diffusion moves particles</mark> from high to low.</li></ul>', icon: "Rules", interaction: "Active transport needs ATP." }],
    highLevelQuestions: ["How does ATP help active transport?"],
    summary: ["Within the lesson, we went over transport.", "Furthermore, water moves in osmosis.", "Some cells swell.", "I learned that diffusion needs no energy.", "I also learned that pumps need ATP."],
  };

  it("rewrites every note line and keeps the bullet layout", () => {
    const slots = extractVoiceLines(note);
    expect(slots).toHaveLength(9);
    const lines = slots.map((slot) => slot.kind === "bullet"
      ? 'By looking at the <mark data-color="yellow">concentration</mark>, you are able to see <mark data-color="yellow">particles move from high to low</mark> w/o energy.'
      : slot.kind === "question" ? "How does it work?" : slot.text.replace(/\.$/, " so it is in the notes."));
    const out = applyVoiceLines(note, slots, lines);
    expect(out.sections[0].body).toMatch(/^<ul><li>By looking at the <mark/);
    expect(out.sections[0].body).toMatch(/<\/li><\/ul>$/);
    expect(out.sections[0].interaction).toBe("Active transport needs ATP so it is in the notes.");
    expect(out.summary[3]).toMatch(/^I learned that/);
  });

  it("keeps the original line when a rewrite breaks the field's rules", () => {
    expect(acceptVoiceLine({ text: "Pumps need ATP.", kind: "sentence" }, "Pumps need ATP. They push ions.")).toBe("Pumps need ATP.");
    expect(acceptVoiceLine({ text: "I learned that pumps need ATP.", kind: "summary", prefix: "I learned that" }, "Pumps need ATP to work.")).toBe("I learned that pumps need ATP.");
    expect(acceptVoiceLine({ text: '<mark data-color="blue">A</mark> b <mark data-color="blue">c</mark>.', kind: "bullet" }, "No highlights at all here.")).toContain("<mark");
    expect(acceptVoiceLine({ text: "Why?", kind: "question" }, "This is not a question.")).toBe("Why?");
  });

  it("never rewrites the exact required lab question", () => {
    const lab = { ...note, question: "How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured?" };
    expect(extractVoiceLines(lab).some((slot) => slot.text === lab.question)).toBe(false);
  });
});
