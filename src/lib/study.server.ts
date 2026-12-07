// Ported from the original NoteIQ api/study.js, with updated student writing guidance;
// the model call now goes through the Lovable AI Gateway instead of a Google API key.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from "zod";
import { streamChatCompletion } from "@lovable.dev/ai-gateway";

export type Spec = { schema: z.ZodType; prompt: string; repair?: (o: any) => unknown; strict?: z.ZodType };

// ---- Exact schemas the NoteIQ front-end validates against ----
const ICONS = [
  'Details', 'Patterns', 'Unanswered Questions', 'Rules', 'Trends', 'Big Idea',
] as const;
const S = z.string().min(1);
const noteProse = S.refine((text) => !/<\/?sub\b/i.test(text) && !/[δΔ]/.test(text), {
  message: 'Use plain note prose without subscript markup or delta symbols.',
}).refine((text) => !/\b\d+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[a-z]*\b|\bsquard\b/i.test(text), {
  message: 'Use accurate equation notation or clear prose, never malformed number-word hybrids.',
});
const sentenceCount = (text: string) => (text.replace(/<[^>]+>/g, ' ').match(/[.!?](?:\s|$)/g) || []).length;
const highlightedProse = noteProse.refine((text) => (text.match(/<mark\b/gi) || []).length >= 3, {
  message: 'Highlight at least three important phrases in each lesson note.',
});
const lessonNoteProse = highlightedProse.refine((text) => sentenceCount(text) === 3, {
  message: 'Use exactly three sentences in each numbered lesson note.',
});
const focusBody = noteProse.refine((text) => {
  const bullets = text.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
  return bullets.length >= 3 && bullets.length <= 5
    && bullets.every((bullet) => (bullet.match(/<mark\b/gi) || []).length >= 3);
}, {
  message: 'Use three to five bullets with at least three highlighted phrases in every bullet.',
});
const iconExplanation = noteProse.refine((text) => sentenceCount(text) === 2, {
  message: 'Explain each icon in exactly two complete sentences.',
}).refine((text) => !/^\s*(?:Details|Big Ideas?|Patterns?|Unanswered Questions|Rules|Trends)\b/i.test(text), {
  message: 'Start directly with the lesson observation; the interface supplies the icon label.',
});
const summarySchema = z.array(noteProse).length(5).refine(
  (lines) => /^I learned that\b/.test(lines[3] ?? '') && /^I also learned that\b/.test(lines[4] ?? ''),
  { message: 'End with I learned that and I also learned that reflection sentences.' },
);

const detectSchema = z.object({
  subject: z.string(),
  topic: z.string(),
  questions: z.array(S),
  sticking: z.array(S).length(3),
  readable: z.boolean(),
});
const photoMarkupSchema = z.object({
  question: noteProse,
  highLevelQuestions: z.array(noteProse).length(3),
  lessonNotes: z.array(z.object({ heading: S, body: lessonNoteProse })).length(4),
  sections: z.array(z.object({
    heading: S, body: S, icon: z.enum(ICONS), interaction: iconExplanation,
    page: z.number().int().min(1),
    x: z.number().min(0).max(90), y: z.number().min(0).max(90),
    w: z.number().min(5).max(100), h: z.number().min(3).max(80),
    added: z.boolean(),
  })).min(4).max(6).refine((sections) => new Set(sections.map((section) => section.icon)).size === sections.length),
  comments: z.array(z.object({ label: S, text: S, color: z.enum(["blue", "green", "orange", "pink"]) })).length(4),
  summary: summarySchema,
});
const focusNoteLooseSchema = z.object({
  question: noteProse,
  highLevelQuestions: z.array(noteProse).length(3),
  sections: z.array(z.object({
    heading: S, body: noteProse, icon: z.enum(ICONS), interaction: noteProse,
    page: z.number().int().min(1),
    x: z.number().min(0).max(90), y: z.number().min(0).max(90),
    w: z.number().min(5).max(100), h: z.number().min(3).max(80),
    added: z.boolean(),
  })).min(4).max(6).refine((sections) => new Set(sections.map((section) => section.icon)).size === sections.length),
  comments: z.array(z.object({ label: S, text: S, color: z.enum(["blue", "green", "orange", "pink"]) })).length(5),
  summary: summarySchema,
});
const focusNoteSchema = z.object({
  question: noteProse,
  highLevelQuestions: z.array(noteProse).length(3),
  sections: z.array(z.object({
    heading: S, body: focusBody, icon: z.enum(ICONS), interaction: iconExplanation,
    page: z.number().int().min(1),
    x: z.number().min(0).max(90), y: z.number().min(0).max(90),
    w: z.number().min(5).max(100), h: z.number().min(3).max(80),
    added: z.boolean(),
  })).min(4).max(6).refine((sections) => new Set(sections.map((section) => section.icon)).size === sections.length, {
    message: "Focus Notes require four to six different allowed icons.",
  }),
  comments: z.array(z.object({ label: S, text: S, color: z.enum(["blue", "green", "orange", "pink"]) })).length(5),
  summary: summarySchema,
});
// Loose copy: models sometimes return pixel coordinates instead of percentages,
// so we validate loosely here, repair the geometry, then strict-validate.
const photoMarkupLooseSchema = z.object({
  question: noteProse,
  highLevelQuestions: z.array(noteProse).length(3),
  lessonNotes: z.array(z.object({ heading: S, body: noteProse })).length(4),
  sections: z.array(z.object({
    heading: S, body: S, icon: z.enum(ICONS), interaction: noteProse,
    page: z.number(), x: z.number(), y: z.number(), w: z.number(), h: z.number(),
    added: z.boolean(),
  })).min(4).max(6).refine((sections) => new Set(sections.map((section) => section.icon)).size === sections.length),
  comments: z.array(z.object({ label: S, text: S, color: z.enum(["blue", "green", "orange", "pink"]) })).length(4),
  summary: z.array(S),
});

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const stripIconPrefix = (value: unknown) => String(value || '').replace(/^\s*(?:Details|Big Ideas?|Patterns?|Unanswered Questions|Rules|Trends)\s*:?\s*/i, '');
export function highlightCoverage(html: string) {
  const words = (text: string) => (text.replace(/<[^>]+>/g, ' ').match(/\S+/g) || []).length;
  const total = words(html);
  const highlighted = (html.match(/<mark\b[^>]*>[\s\S]*?<\/mark>/gi) || []).reduce((sum, mark) => sum + words(mark), 0);
  return total ? highlighted / total : 0;
}
function ensureHighlights(value: unknown, minimum: number, color: string) {
  let html = String(value || '');
  const fill = (body: string) => {
    let count = (body.match(/<mark\b/gi) || []).length;
    for (let added = 0; count < minimum && added < minimum; added += 1) {
      const parts = body.split(/(<[^>]+>)/g);
      let insideMark = false;
      let changed = false;
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index] ?? '';
        if (/^<mark\b/i.test(part)) { insideMark = true; continue; }
        if (/^<\/mark>/i.test(part)) { insideMark = false; continue; }
        if (part.startsWith('<') || insideMark || !/[A-Za-z0-9]/.test(part)) continue;
        const phrase = part.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 64).trim();
        if (!phrase) continue;
        const start = part.indexOf(phrase);
        parts[index] = part.slice(0, start) + `<mark data-color="${color}">${phrase}</mark>` + part.slice(start + phrase.length);
        body = parts.join('');
        count += 1;
        changed = true;
        break;
      }
      if (!changed) {
        const existing = /(<mark\b[^>]*>)([^<]*\s+[^<]*)(<\/mark>)/i.exec(body);
        if (!existing) break;
        const words = (existing[2] || '').trim().split(/\s+/);
        if (words.length < 2) break;
        const middle = Math.ceil(words.length / 2);
        const replacement = (existing[1] || '') + words.slice(0, middle).join(' ') + '</mark> '
          + (existing[1] || '') + words.slice(middle).join(' ') + (existing[3] || '</mark>');
        body = body.slice(0, existing.index) + replacement + body.slice(existing.index + existing[0].length);
        count += 1;
      }
    }
    // Count alone can be satisfied by tiny isolated terms. Cover most lesson
    // wording as well, retaining short unhighlighted gaps and the original text.
    for (let added = 0; highlightCoverage(body) < 0.7 && added < 100; added += 1) {
      const parts = body.split(/(<[^>]+>)/g);
      let insideMark = false;
      let changed = false;
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index] ?? '';
        if (/^<mark\b/i.test(part)) { insideMark = true; continue; }
        if (/^<\/mark>/i.test(part)) { insideMark = false; continue; }
        if (part.startsWith('<') || insideMark) continue;
        const phrase = /\S+(?:\s+\S+){0,3}/.exec(part);
        if (!phrase) continue;
        parts[index] = part.slice(0, phrase.index) + `<mark data-color="${color}">${phrase[0]}</mark>` + part.slice(phrase.index + phrase[0].length);
        body = parts.join('');
        changed = true;
        break;
      }
      if (!changed) break;
    }
    return body;
  };
  if (/<li\b/i.test(html)) return html.replace(/(<li\b[^>]*>)([\s\S]*?)(<\/li>)/gi, (_, open, body, close) => open + fill(body) + close);
  return fill(html);
}
export function repairFocusNote(o: any) {
  const colors = ['yellow', 'blue', 'green', 'pink', 'orange', 'purple'];
  return { ...o, sections: (o.sections || []).map((section: any, index: number) => ({
    ...section,
    interaction: stripIconPrefix(section.interaction),
    body: ensureHighlights(section.body, 3, colors[index % colors.length] ?? 'yellow'),
  })) };
}
export function repairPhotoMarkup(o: any) {
  const compact = (value: unknown, max: number) => {
    const text = String(value || '').trim();
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return (end > max * 0.58 ? cut.slice(0, end + 1) : cut.slice(0, Math.max(1, cut.lastIndexOf(' ')))).trim() + '…';
  };
  const fix = (value: unknown, lo: number, hi: number) => {
    let n = Number(value);
    if (!Number.isFinite(n)) n = lo;
    if (n > hi && n / 10 <= hi) n /= 10;
    return clamp(n, lo, hi);
  };
  const sections = (o.sections || []).map((section: any) => ({
    heading: compact(section.heading, 56), body: compact(section.body, 2400),
    icon: section.icon, interaction: stripIconPrefix(section.interaction).trim(),
    page: Math.max(1, Math.round(Number(section.page) || 1)),
    x: fix(section.x, 0, 90), y: fix(section.y, 0, 90),
    w: fix(section.w, 5, 100), h: fix(section.h, 3, 80),
    added: section.added === true,
  }));
  const labels = ['Big Idea', 'Patterns', 'Unanswered Questions', 'Rules'];
  const colors = ['blue', 'green', 'orange', 'pink'];
  const comments = (o.comments || []).slice(0, 4).map((comment: any, index: number) => ({
    label: compact(comment.label || labels[index], 32),
    text: compact(comment.text || sections[index % sections.length]?.interaction || 'Review this area of the source notes.', 240),
    color: colors.includes(comment.color) ? comment.color : colors[index],
  }));
  while (comments.length < 4) {
    const index = comments.length;
    comments.push({ label: labels[index], text: compact(sections[index % sections.length]?.interaction || 'Review this area of the source notes.', 240), color: colors[index] });
  }
  let summary: string[] = (o.summary || []).filter(Boolean).join(' ').replace(/<[^>]*>/g, ' ')
    .split(/(?<=[.!?])\s+/).map((line: string) => compact(line, 280)).filter(Boolean);
  summary = summary.filter((line, index) => summary.findIndex((other) => other.toLowerCase().replace(/[^a-z0-9]/g, '') === line.toLowerCase().replace(/[^a-z0-9]/g, '')) === index).slice(0, 5);
  const fill = [
    `The ${sections[0]?.heading || 'first section'} records an important idea from the source notes.`,
    `The ${sections[1]?.heading || 'next section'} adds a related detail.`,
    `The ${sections[2]?.heading || 'final section'} connects another example from the page.`,
    'I can use these notes to explain the topic more clearly.',
  ];
  let index = 0;
  while (summary.length < 5) {
    const sentence = fill[index++ % fill.length] ?? '';
    if (!summary.includes(sentence)) summary.push(sentence);
  }
  if (!/^I learned that\b/.test(summary[3] ?? '')) summary[3] = `I learned that ${(summary[3] || 'the lesson connected its main ideas.').replace(/^I (?:learned|can)\b[,:]?\s*/i, '')}`;
  if (!/^I also learned that\b/.test(summary[4] ?? '')) summary[4] = `I also learned that ${(summary[4] || 'the details support the main idea.').replace(/^I (?:also )?(?:learned|can)\b[,:]?\s*/i, '')}`;
  return { question: compact(o.question, 180), sections, comments, summary,
    highLevelQuestions: o.highLevelQuestions,
    lessonNotes: o.lessonNotes.map((part: any, index: number) => ({ heading: compact(part.heading, 56), body: ensureHighlights(compact(part.body, 2400), 3, ['yellow', 'blue', 'green', 'pink'][index % 4] ?? 'yellow') })),
  };
}

const trfSchema = z.object({
  topic: S.refine((text) => text.trim().split(/\s+/).length <= 2, "Use a one- or two-word topic."),
  initial: S.refine((text) => !/\[unclear\]/i.test(text), 'Always provide a lesson-grounded initial question.'),
  source: S.endsWith(" note"),
  question: S,
  vocabulary: z.array(S).length(2),
  // Gemini supports homogeneous arrays, not JSON Schema tuple-style items arrays.
  know: z.array(S).length(2).refine(
    (lines) => /^I know\b/.test(lines[0] ?? '') && /^I also know that\b/.test(lines[1] ?? ''),
    'Use the requested I know / I also know that prefixes.',
  ),
  steps: z.array(z.object({
    work: S.max(180, 'Keep each work entry compact enough for the Work column.').refine((text) => !/\[unclear\]/i.test(text), 'Provide reviewable work rather than an unclear marker.').refine((text) => !/\\(?:begin|end)\{/i.test(text), 'Use one short equation per step instead of a LaTeX environment.'),
    description: S.refine((text) => {
      const words = text.trim().split(/\s+/).length;
      return words >= 2 && words <= 5;
    }, 'Use two to five words per step.'),
  })).length(3),
  confusion: S,
  tutorial: S,
});

const studySchema = z.object({
  items: z.array(z.object({ question: S, answer: S, hint: S })).length(5),
});
const rewriteSchema = z.object({ text: S });

const STUDENT_NOTE_STYLE = [
  'Write like a 9th grader explaining class notes in their own words, not a teacher, textbook, or polished AI essay. KEEP THE VOCABULARY SIMPLE, but keep the ideas accurate.',
  'Use the following student passage as the main WRITING-STYLE reference, never as a source of facts for the uploaded lesson: "An exothermic rxn has products w/ lower potential energy than reactants, as energy is released from the rxn. An endothermic rxn has products with higher potential energy than reactants, as energy is absorbed by the rxn. Therefore, an exothermic rxn will have a negative enthalpy value, and an endothermic rxn will have a positive enthalpy value. The transition state (or activated complex) is the intermediate point between two stable compounds. At this point, bonds in the reactants are being broken, and bonds in the products are being formed. When reactants collide with enough energy, they can proceed over this transition state energy hump to the products. If the energy of a transition state is greater, the rxn rate will be slower because fewer collisions will have enough energy to pass this hump. If the energy of a transition state is lower, a rxn will proceed with a faster rxn rate because more collisions have enough energy to get over this hump."',
  'Match that passage\'s direct definitions, side-by-side comparisons, and cause-and-effect explanations. State what happens, then explain why with natural links such as "as", "because", "therefore", "when", or "if". Use these links only when the source supports the connection, not in every sentence.',
  'Use common everyday words and a 9th-grade reading level even for AP classes. Prefer "shows", "explains", "causes", "changes", "helps", "harms", and "means" over fancy words such as "delineates", "accentuates", "substantiates", "underscores", or "elucidates". Preserve needed lesson terms such as potential energy, enthalpy, and transition state instead of replacing them with vague words.',
  'Use short descriptive headings and direct sentences. Lead with the person, group, concept, or equation, then explain what it does or means. Allow a natural mix of short definitions and slightly longer explanations, rather than making every sentence sound the same.',
  'Light student-note abbreviations like "rxn" for reaction in chemistry and "w/" for with are allowed when clear, but use them sparingly and never force them into unrelated subjects. Do not use texting slang, deliberate grammar mistakes, or fake personal experiences.',
  'Every sentence should add a source-based fact or connection. Avoid broad claims, repetition, rhetorical filler, formal essay introductions, and stock phrases like "This highlights the significance of". Keep the required sentence counts, bullet structure, highlights, TRF prefixes, and math formatting; adapt the voice inside those structures rather than copying the reference paragraph length.',
  'Apply this voice to EVERY prose field, including icon interactions, comments, questions, summaries, and TRF definitions, knowledge, confusion, and tutorial questions, not only the main notes. For example, prefer "If the energy hump is higher, fewer collisions have enough energy to get over it. This makes the rxn slower because fewer particles can form products." over "Increasing the activation energy reduces the percentage of collisions capable of reaching the transition state. This fundamental relationship dictates the overall reaction rate." Keep scientific distinctions accurate: enough energy is not the same as enough force.',
  'Before returning, simplify the surrounding wording without removing the scientific or academic terms needed to explain the lesson correctly.',
  'Avoid abbreviations with internal periods in note prose: write US rather than U.S. so sentence boundaries remain clear.',
  'For higher-level and tutorial questions, use direct How, Why, or What questions about comparisons, causes, significance, or unresolved consequences.',
  'For summaries, establish the lesson\'s main idea and relevant context first, connect specific developments and their consequences next, then use the required personal-reflection sentence starters.',
  'Paraphrase the uploaded lesson naturally, and never import chemistry facts or other content from the writing-style reference into a different lesson.',
].join(' ') + ' ';

const SIMPLE_VOCABULARY_CHECK = ' FINAL SELF-EDIT: Review EVERY prose field before returning JSON, especially icon explanations, comments, summaries, and TRF text. Make it sound like a 9th grader\'s clear class notes using direct definitions, comparisons, and explanations of what happens and why. Do not leave formal wording in secondary fields: replace "dictate" with "determine", "yields" with "gives", "possess" with "have", "sufficient" with "enough", "spatial orientation" or "geometric alignment" with "right orientation", and "This fundamental relationship" with the actual lesson idea. Use "deep faith" instead of "profound foundation", "strong faith" instead of "fervent faith", "cruelty" instead of "atrocities", "weakened" instead of "eroded", and "showed" instead of "demonstrated" when the meaning stays accurate. Preserve necessary lesson terms, including transition state, potential energy, and enthalpy, along with names and accurate math or science notation. Read each sentence against the student reference: if it sounds like an adult textbook rather than a student explaining the lesson, rewrite it simply. Check that light abbreviations are clear and that no facts came from the style reference rather than the uploaded lesson. ';

const SYSTEM = [
  "You are NoteIQ's study assistant for a high-school AVID student.",
  'Base everything ONLY on the provided photos of the student\'s notes.',
  'Never guess unreadable handwriting — write [unclear] instead.',
  'Label any useful information added beyond the photos as added=true.',
  'Format math and science correctly (fractions, exponents, roots, subscripts, arrows) and double-check calculations.',
  'Use clear, student-level wording. Never invent the student\'s name, class, or period.',
  'Return only the JSON object described by the schema.',
].join(' ');

export function buildRequest(action: unknown, data: unknown): Spec | null {
  const d = (data && typeof data === "object" ? data : {}) as any;
  switch (action) {
    case 'detect':
      return {
        schema: detectSchema,
        prompt: `These are photos of a student's class notes. The student's classes are: ${JSON.stringify(d.classes || [])}. `
          + 'Identify the subject (use the matching class name when it fits), the topic, the short questions visible in the notes (questions), ordered from easiest to most difficult, '
          + 'and exactly 3 possible sticking points (sticking) a student might have. Set readable=false if the notes are too blurry or dark to read. '
          + 'Base everything only on what is visible.',
      };
    case 'photo-markup':
      return {
        schema: photoMarkupLooseSchema,
        repair: repairPhotoMarkup,
        strict: photoMarkupSchema,
        prompt: STUDENT_NOTE_STYLE + `Create a Photo Focus Note from the uploaded notes for class "${d.subject}", topic "${d.topic}". `
          + 'question: a concise essential question. For a gas production lab using vinegar and tablets, use exactly: How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured? '
+ 'sections: 4–6 distinct icons chosen only from Details, Big Idea, Patterns, Unanswered Questions, Rules and Trends; use five whenever the lesson supports five. Each interaction is exactly two complete sentences, using the same structure as a Focus Note: sentence 1 states a specific lesson observation and sentence 2 explains its application or significance in that lesson. For example: "The graph repeats an increase and decrease across each interval. This repetition connects the turning points to the changing slope." Never begin with an icon name or generic phrasing such as "Patterns reveals"; the interface adds "Patterns: " itself. Never describe WHERE an icon appears in the pictures. These are numbered icon explanations, separate from lessonNotes. '
           + 'lessonNotes: exactly 4 different important lesson parts. Each has a short heading and a body of exactly 3 sentences explaining what was taught and learned. Highlight MUCH more: highlight 70–85% of the lesson content, with 2–4 important phrases or claims in EVERY sentence, not just a few isolated words. Use <mark data-color="yellow|green|blue|pink|orange|purple">...</mark> and a different main color per part (yellow, blue, green, pink). Leave small connecting words unhighlighted rather than coloring a whole paragraph. The interface numbers these 1–4 under Notes and places Icons below them. '
           + 'For math lessons, explain in clear words what each equation, variable, and relationship represents rather than writing a step-by-step solution in prose. Never use malformed number-word hybrids such as "1twox", "1five x squard", or "four x / 2 sqrt". If an exact equation is useful, use short standard notation such as A = x(10 - x), and double-check every coefficient, exponent, and sign. '
          + 'highLevelQuestions: exactly 3 higher-level questions. comments: 4 brief source-grounded observations. summary: exactly 5 distinct sentences; sentences 1–3 summarize the lesson, sentence 4 starts exactly "I learned that", and sentence 5 starts exactly "I also learned that". '
          + 'Use plain prose without subscript markup or Greek/special math symbols: write Ea rather than E with a subscript, and spell out or omit delta rather than using δ. Use only visible content; write [unclear] rather than guessing unreadable source text. Keep valid percentage coordinates for compatibility, but no outlines will be displayed. Set added=true for added information. '
          + SIMPLE_VOCABULARY_CHECK,
      };
    case 'focus-note':
      return {
        schema: focusNoteLooseSchema,
        repair: repairFocusNote,
        strict: focusNoteSchema,
        prompt: STUDENT_NOTE_STYLE + `Create a Focus Note for class "${d.subject}", topic "${d.topic}", based only on the uploaded photos. `
          + 'question: one essential question. For a gas production lab using vinegar and tablets, use exactly: How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured? '
+ 'sections: 4–6 sections using distinct icons chosen ONLY from Details, Big Idea, Patterns, Unanswered Questions, Rules and Trends; use five whenever the lesson supports five. Include a short content heading and 3–5 concise bullet points of accurate lesson notes in body using <ul><li>...</li></ul>. Highlight MUCH more: highlight 70–85% of the lesson content in EVERY bullet, marking important definitions, relationships, examples and conclusions rather than only isolated terms. Use at least 3–5 highlighted phrases or claims per bullet with <mark data-color="yellow|blue|green|pink|orange|purple">...</mark>, using a different main color per section in order yellow, blue, green, pink, orange, purple. Leave small connecting words unhighlighted rather than coloring whole paragraphs. '
           + 'interaction: exactly two complete sentences, using the same structure as a Photo Focus Note: sentence 1 states a specific lesson observation and sentence 2 explains its application or significance in that lesson. For example: "The graph repeats an increase and decrease across each interval. This repetition connects the turning points to the changing slope." Never begin with an icon name or generic phrasing such as "Patterns reveals"; the interface adds "Patterns: " itself. Never give a photo location or revision instruction. Use the canonical icon name in the interface, with Big Idea displayed as Big Ideas. comments: exactly 5 concise explanations; interaction is used for any remaining section. '
           + 'For math lessons, explain in clear words what each equation, variable, and relationship represents rather than writing a step-by-step solution in prose. Never use malformed number-word hybrids such as "1twox", "1five x squard", or "four x / 2 sqrt". If an exact equation is useful, use short standard notation such as A = x(10 - x), and double-check every coefficient, exponent, and sign. '
          + 'highLevelQuestions: exactly 3 thoughtful higher-level questions. summary: exactly 5 concise sentences; sentences 1–3 synthesize the lesson, sentence 4 starts exactly "I learned that", and sentence 5 starts exactly "I also learned that". Do NOT include connection/revision space, an applying-learning activity, or those phase headings. The interface places Source pictures after all notes, then HLQ, then Summary. '
          + 'Use plain prose without subscript markup or Greek/special math symbols: write Ea rather than E with a subscript, and spell out or omit delta rather than using δ. Include source page and valid percentage coordinates for compatibility. Do not invent facts, personal details, measurements or results. Use [unclear] for unreadable source text and added=true for added information. '
          + SIMPLE_VOCABULARY_CHECK,
      };
    case 'trf':
      return {
        schema: trfSchema,
        prompt: STUDENT_NOTE_STYLE + `Prepare an editable TRF STUDY DRAFT for class "${d.subject}", topic "${d.topic}" from the uploaded photos. Apply this style specifically to vocabulary, know, confusion, and tutorial while preserving every required prefix, length limit, and equation format. `
          + `Visible questions: ${JSON.stringify(d.questions || [])}. Student's selected initial question: ${d.initial || ''}. Student's stated confusion: ${d.stuck || ''}. `
          + 'topic: exactly one or two words (e.g. Optimization). initial: ALWAYS provide a usable question. Whenever the source contains any mathematical, chemistry, physics, or other calculation-based lesson content, ALWAYS choose a question that requires visible mathematical work. Prefer the easiest complete worked example, such as mole-to-mole conversions for AP Chemistry or an optimization problem requiring primary and secondary equations, substitution, differentiation, and solving. Only choose a conceptual question when the source contains no calculation-based content anywhere. If there is no visible question, create the easiest lesson-grounded calculation study question from visible concepts without inventing numerical givens; never write [unclear] for initial. source: the exact class name followed by " note". question: retain a short internal lesson description for compatibility; no EQ is displayed. '
          + 'vocabulary: exactly two strings, each a relevant academic word followed by its definition. know: exactly two factual statements, first starting "I know", second "I also know that". Use plain-language sentences for know, vocabulary, and descriptions; keep LaTeX equations only in steps.work. These are suggested statements for student review, not claims of personal participation. '
          + 'steps: exactly three corresponding work/description pairs. For math/chemistry show correctly solved equations in work, with proper LaTeX inside $...$ for fractions, exponents, subscripts and units, never computer-style raw syntax. Keep each work entry compact enough for a narrow column: use exactly one short equation per entry, distribute multi-part work across the three entries, and never use LaTeX environments such as aligned. For conceptual lessons give concrete reasoning or a diagram description grounded in the notes. Never use [unclear] as work. Each description is exactly 2–5 words, such as "Write area function" or "Differentiate both sides". Double-check calculations; never invent numerical givens. '
          + 'confusion: preserve the student\'s stated confusion if provided; otherwise suggest a gap to REVIEW, not an invented personal experience. Do not prefix confusion with a question mark. tutorial: a question based on that confusion, different from the initial question, with no EQ label. The interface adds ! and ? arrows anchored to the work, labels the left column Work: and the right column Steps:, and does not display an EQ. '
          + 'Do not assign scores, check tutorial participation boxes, claim a tutorial happened, or imitate handwriting. Use [unclear] when missing evidence prevents completion. '
          + SIMPLE_VOCABULARY_CHECK,
      };
    case 'rewrite':
      return {
        schema: rewriteSchema,
        prompt: `Rewrite the following text. Instruction: "${d.instruction || 'Make simpler'}". Section: "${d.section || ''}". `
          + `Original text:\n${d.text || ''}\n\nReturn only the rewritten text in {text}. Keep the meaning, use student-level wording, `
          + 'preserve math formatting and any [unclear] markers.',
      };
    case 'study': {
      const type = d.type || 'Flashcards';
      const guidance = ({
        Flashcards: 'question = a term or prompt, answer = its definition or explanation, hint = a memory aid.',
        '5-question quiz': 'question = a quiz question, answer = the correct answer, hint = a helpful hint.',
        'Tutorial practice': 'question = a question a tutor or group might ask about the Point of Confusion, answer = a strong response, hint = a hint.',
        'Test study guide': 'Combine the notes into 5 review questions with answers and hints.',
      } as Record<string, string>)[type] || 'question, answer, and hint for each item.';
      return {
        schema: studySchema,
        prompt: `Create study material of type "${type}" from these saved notes: ${JSON.stringify(d.notes || [])}. `
          + `Return exactly 5 items. ${guidance} Base everything on the notes.`,
      };
    }
    default:
      return null;
  }
}


const MODEL = "google/gemini-3.8-flash";
const DAILY_LIMIT = 150;

// Approximate per-instance daily counter (no passcode; this protects the quota).
let counterDay = "";
let counter = 0;
export function withinLimit() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== counterDay) { counterDay = today; counter = 0; }
  if (counter >= DAILY_LIMIT) return false;
  counter += 1;
  return true;
}

function imageParts(images: unknown) {
  return (Array.isArray(images) ? images : [])
    .filter((u): u is string => typeof u === "string" && u.startsWith("data:"))
    .slice(0, 8)
    .map((u) => ({ type: "image_url" as const, image_url: { url: u } }));
}

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const a = t.indexOf("{"); const b = t.lastIndexOf("}");
  return JSON.parse(a >= 0 && b > a ? t.slice(a, b + 1) : t);
}

export async function runSpec(spec: Spec, images: unknown) {
  const jsonSchema = z.toJSONSchema(spec.schema, { target: "draft-7" }) as Record<string, unknown>;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let text = "";
    try {
      const stream = await streamChatCompletion({
        model: MODEL,
        temperature: 0.3,
        max_tokens: 8192,
        response_format: { type: "json_schema", json_schema: { name: "result", schema: jsonSchema } },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: [{ type: "text", text: spec.prompt }, ...imageParts(images)] },
        ],
      });
      for await (const ev of stream as AsyncIterable<any>) {
        const piece = ev?.choices?.[0]?.delta?.content;
        if (typeof piece === "string") text += piece;
      }
    } catch (e) {
      // Network/gateway failures are not replayed automatically (generation may have run).
      throw e;
    }
    try {
      const object = spec.schema.parse(extractJson(text));
      const repaired = spec.repair ? spec.repair(object) : object;
      return spec.strict ? spec.strict.parse(repaired) : repaired;
    } catch (e) {
      lastErr = e; // invalid JSON/shape: ask again, like the original
    }
  }
  throw lastErr;
}
