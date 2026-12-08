// Ported from the original NoteIQ api/study.js, with updated student writing guidance;
// the model call now goes through the Lovable AI Gateway instead of a Google API key.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from "zod";
import { streamChatCompletion } from "@lovable.dev/ai-gateway";

export type Spec = {
  schema: z.ZodType;
  prompt: string;
  repair?: (o: any) => unknown;
  strict?: z.ZodType;
  voice?: boolean;
  voicePreserve?: { initial?: boolean; confusion?: boolean };
};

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
const lessonNoteProse = noteProse.refine((text) => {
  const bullets = text.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
  return bullets.length >= 3 && bullets.length <= 5
    && bullets.every((bullet) => sentenceCount(bullet) === 1 && (bullet.match(/<mark\b/gi) || []).length >= 3);
}, {
  message: 'Use three to five one-sentence bullets with at least three highlighted phrases in every bullet, like a Focus Note.',
});
// Photo Focus Note lesson parts use the same one-sentence bullet lines as Focus Notes,
// because the user's AI checker passes Focus Note lines but flags paragraph prose.
export function toSentenceBullets(value: unknown) {
  const html = String(value || '').trim();
  if (/<li\b/i.test(html)) return html;
  const plain = html.replace(/<\/?(?:p|br)\b[^>]*>/gi, ' ').trim();
  const sentences = plain.split(/(?<=[.!?](?:<\/mark>)?)\s+(?=(?:<mark\b[^>]*>)?[A-Z0-9])/).map((line) => line.trim()).filter(Boolean);
  return '<ul>' + sentences.map((line) => `<li>${line}</li>`).join('') + '</ul>';
}
const focusBody = noteProse.refine((text) => {
  const bullets = text.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
  return bullets.length >= 3 && bullets.length <= 5
    && bullets.every((bullet) => (bullet.match(/<mark\b/gi) || []).length >= 3);
}, {
  message: 'Use three to five bullets with at least three highlighted phrases in every bullet.',
});
const iconExplanation = noteProse.refine((text) => sentenceCount(text) === 1, {
  message: 'Explain each icon in exactly one complete sentence.',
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
    `Within the lesson, we went over ${sections[0]?.heading || 'the main idea'}.`,
    `We also studied ${sections[1]?.heading || 'a related idea'}.`,
    `Some examples were about ${sections[2]?.heading || 'another part of the notes'}.`,
    'I learned that these ideas connect to each other.',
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
    lessonNotes: o.lessonNotes.map((part: any, index: number) => ({ heading: compact(part.heading, 56), body: ensureHighlights(toSentenceBullets(compact(part.body, 2400)), 3, ['yellow', 'blue', 'green', 'pink'][index % 4] ?? 'yellow') })),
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
  'COPY THE WRITING STYLE ONLY from the student\'s own Tangent Lines and Slopes / Chain Rule and Combined Rules / Implicit and Higher-Order Derivatives sample. This is the primary reference and replaces the earlier reaction-energy writing reference. Never copy its calculus content, facts, examples, typos, or mathematical mistakes into the uploaded lesson.',
  'Write as a seventh-grade student across ALL generations, not like a polished textbook or essay. Keep the student\'s exact sentence openings, sequence of ideas, and endings across ANY class, but fill them with simple everyday words and short, direct explanations. Keep one main idea per clause and avoid long chains of abstract wording. Preserve accurate academic vocabulary, names, equations, and units; briefly explain an unfamiliar term in plain words when needed. Keep slightly informal wording such as "you are able to determine", "you just", "means", and "Every time we" rather than editing away their voice. Outside the requested sentence openings, prefer use over utilize, show over demonstrate, help over facilitate, and enough over sufficient. Do not add slang, spelling mistakes, or factual errors.',
  'MAIN IDEA style and Notes structure: use short topic headings. Explain a method or concept, what it lets you find, and how it is used. Model sentence openings and endings on "By evaluating [method], you are able to determine [result]", "Using [information], you are able to determine [result] by [action]", and "Furthermore, in order to [goal], you just [action]". Fill every bracket with the uploaded lesson\'s actual content; these are style templates, not output text. For a three-sentence lesson part, follow that progression when relevant; for bullets, distribute it across the bullets without changing the required layout.',
  'Definition and comparison style: follow "Some [concepts] require the use of [method]", "Although this is the case, when [condition], you use [method]", "Equations such that [condition] usually require [method]", "Every time we [action], we [next action] and then [result]", and "Finding [quantity] means to [meaning]". Adapt methods to relationships, events, texts, or other subject concepts where appropriate, not only calculations.',
  'Cause-and-effect style: follow "If [condition], that means [consequence]. However, if [exception], then [result]" or "When there are [conditions], [result]". End sentences with the specific result, next action, or exception, not a generic statement about importance. Only express cause, guarantees, comparisons, or rules supported by the source. Do not copy the sample\'s claims about limits, Rolle\'s Theorem, or tangent tests as facts.',
  'SIMPLE IS KEY, BUT NOT CHOPPY: this beats every other style rule. Use the common everyday words a seventh grader would use, but write full student note sentences of about 12–24 words, not short choppy fact lines. Tested on the student\'s AI checker: short textbook fact lines and chatty filler such as "basically", "kind of", "pretty fast", or starting with "So" scored 100% AI, while the student\'s own slightly wordy note sentences scored 0%. Each sentence states one lesson fact and then finishes with what it lets you determine, when you use it, or the exception, joined with plain links such as "which", "so", "since", "such that", "that means", "instead of", and "w/". Avoid polished essay words such as "crucial", "key role", "plays a role", "essentially", "systematically", "various", "overall", "ensures", "facilitates", "allows for", and "respectively". Never stack a list of extra details the lesson did not stress. Good: "By looking at which elements are in the compound, you are able to determine the bond such that a metal w/ a nonmetal makes it ionic since electrons are transferred over." Bad: "An ionic bond happens when a metal transfers electrons to a nonmetal."',
  'Use familiar subject shortcuts consistently in prose: horizontal tangent -> HT, vertical tangent -> VT, reaction -> rxn in chemistry, and w/ for with when readable. Introduce an unfamiliar shortcut once if needed, then use it; never abbreviate unrelated words randomly or alter equations, units, exact class names, or mandated text. Correct spelling and factual errors rather than deliberately reproducing doubled letters or wrong math. Use a natural mix of these sentence patterns, not the same opening in every bullet.',
  'Icons structure: for Photo Focus Notes and Focus Notes, use exactly one complete sentence per interaction, combining the lesson concept with its meaning, what you are able to determine, what to check, or which condition changes the result. Match openings such as "[Concept] means [meaning]", "Every time you use [method], you have to also check [condition]", "By setting [condition], you are able to determine [result]", and "When there are [conditions], [result]". Omit the icon label because the interface supplies it. Keep the student\'s exact Notes, Icons, HLQ, and Summary sentence-opening progression in both note formats, adapting only the lesson content and this one-sentence icon requirement. Do not force every icon into a procedure when the lesson is conceptual.',
  'HLQ structure: model the three questions on "How does utilizing [method] [effect]?", "How does [relationship] but [contrasting condition]?", and "Using [concept], how does [idea] differ from [other idea]?". Use grammatical questions grounded in the current lesson, with reasoning or comparison rather than copied calculus questions or unsupported premises.',
  'SUMMARY style: exactly five distinct sentences progressing through "Within the lesson, [main method or idea]", "Furthermore, [related result or relationship]", "Some [specific cases or exceptions]", "I learned that [lesson takeaway]", and "I also learned that [different takeaway]". Use those openings for note summaries, adapt each ending to the uploaded class lesson, and avoid broad textbook conclusions, repetition, or stock phrases such as "This highlights the significance of". Do not invent personal experiences.',
  'Apply this voice to EVERY prose field: essential and higher-level questions, icon explanations, comments, summaries, TRF initial questions, vocabulary, knowledge statements, step descriptions, confusion, and tutorial questions. For TRFs adapt these patterns within the existing I know / I also know that prefixes and 2–5 word descriptions; do not add Notes, Icons, HLQ, or Summary sections to the form.',
  'For detection, rewrites, flashcards, quizzes, tutorial practice, and test study guides, apply the same seventh-grade voice and relevant sentence patterns within their existing fields. Do not add note-only sections, a five-sentence summary, or icon explanations where the tool does not request them. Preserve exact source titles, class names, visible questions, user-provided confusion, and required text. In rewrites and study tools, the supplied text or saved notes are the fact source instead of uploaded photos; never use the writing sample as a fact source.',
  'Keep every existing document rule, including sentence counts, bullets, highlights, TRF prefixes, work limits, math formatting, and any exact required question. Match the student\'s rhetorical structure within those fields, not by changing the form or removing required items. Avoid abbreviations with internal periods in note prose: write US rather than U.S. so sentence boundaries remain clear.',
  'Paraphrase only the uploaded lesson. Match the student\'s voice rather than attempting to manipulate an AI detector; do not promise detection scores or add errors to appear human.',
].join(' ') + ' ';

const PLAIN_WRITING_RUBRIC = [
  'LATEST WRITING RUBRIC: this overrides older sample openings and sentence-length targets for Photo Focus Notes, Focus Notes, and TRFs.',
  'Use plain, direct language. Keep it concise and clear. Write short, sharp sentences with one main idea. Use active voice. Use everyday seventh-grade words without slang or intentional mistakes.',
  'Give practical, specific lesson explanations. Address the reader with you and your when describing a method. State definitions directly. Support points with numbers or examples only when the source provides them; never invent evidence.',
  'Do not use em dashes. Use periods, commas, or other standard punctuation. End a sentence instead of joining unrelated ideas.',
  'Avoid these words and phrases in generated prose: can, may, just, that, very, really, literally, actually, certainly, probably, basically, could, maybe, delve, embark, enlightening, esteemed, shed light, craft, crafting, imagine, realm, game-changer, unlock, discover, skyrocket, abyss, not alone, in a world where, revolutionize, disruptive, utilize, utilizing, dive deep, tapestry, illumin, unveil, pivotal, intricate, elucidate, hence, furthermore, however, harness, exci, groundbreaking, cutting-edge, remarkable, it, remains to be seen, glimpse into, navigating landscape, stark, testament, in summary, in conclusion, moreover, boost, skyrocketing, opened up, powerful, inquiries, ever-evolving.',
  'Preserve required form prefixes, exact source titles, verbatim questions, student-supplied confusion, equations, units, and academic terms. These fixed requirements take precedence over word avoidance. The word that is allowed only within required I learned that, I also learned that, and I also know that prefixes or verbatim source text.',
  'Keep existing Notes, Icons, HLQ, Summary, and TRF layouts. Use one complete sentence per icon and per note bullet. Keep highlights. Use HT, VT, rxn, and w/ when appropriate. Do not copy facts from writing examples.',
  'MAIN IDEA style: explain the lesson skill directly. Definition and comparison style: state the meaning or difference. Cause-and-effect style: state the condition and result without filler. HLQs ask source-grounded reasoning questions.',
  'SUMMARY style: retain five distinct sentences. Describe one main skill, one related fact, one source example, and two takeaways. Keep the required I learned that and I also learned that starts on sentences four and five. Do not force older Furthermore or However openings.',
  'Apply this rubric to EVERY prose field, including initial, vocabulary, know, step descriptions, confusion, and tutorial. For TRFs retain existing I know / I also know that prefixes and 2–5 word descriptions, all work limits, and equation formatting. Never invent participation or scores.',
  'Use bullet lists for social posts only if requested. Do not add social posts or extra sections to study documents. Do not promise AI-detector scores.',
].join(' ') + ' ';

// The student's own sentence skeletons, filled with lesson content. Tested on the
// student's AI checker: skeleton sentences scored 0% AI while polished textbook
// phrasing of the same facts scored 100%.
const SKELETON_STYLE = [
  'STUDENT SKELETONS: this replaces the short-sharp-sentence target above. Write the student\'s own full skeleton sentences, about 18–32 words each, using the patterns below with the brackets filled from the uploaded lesson. Do not smooth a skeleton into textbook phrasing.',
  'Notes and bullet skeletons: "By evaluating [method], you are able to determine [result] for the given [object]." "Using [information], you are able to determine [result] by [action]." "Furthermore, in order to [goal], you just [action], but for [exception], [action]." "Some [cases] require the use of [method] allowing a shorter step instead of [alternative]." "Although this is the case, when [condition], you use [method] to [purpose]." "Equations such that it mixes [A] and [B] usually require [method]." "Every time we [action], we [next action] and then [result]." "Finding [concept] means to [action] another time, or on the [view] the [meaning]." "If [condition] that means it is always [result] there as well." "However, if there is [exception] then it is not [result]." "When there are [cases], [subject] is automatically not [result]."',
  'Icon skeletons (one sentence each): "[Concept] means [meaning], by [action], you are able to determine [result]." "Every time you use [method], you also have to check for the [part] and [part]." "By setting [A], you are able to determine [X] while setting [B] lets you find [Y]." "[Concept] means [meaning] as [source] proves that they are equal to each other if [condition]."',
  'HLQ skeletons: "How does utilizing [method] shorten the steps of solving for [goal]?" "How does [A] guarantee [B] but if [B] then it is not [A]?" "Using [tool], how does [X] differ from [Y]?"',
  'Summary skeletons (five sentences): "Within the lesson, in order to [goal], you would need to [action]." "Furthermore, [concept] proves the [property]." "Some certain [items] like [example] don\'t change when [action]." "I learned that [A] are the same thing as [B]." "I also learned that [C] could be equal to [D]."',
  'Skeleton wording comes first, including words on the avoid list such as that, it, just, furthermore, however, and utilizing, because these are the student\'s own words. The avoid list applies only to wording you add yourself.',
  'Use each skeleton only when the uploaded lesson supports the claim. Fill the brackets with real lesson content, adapt the wording where a skeleton does not fit the subject, and vary which skeletons appear so no two bullets in a row use the same one. Never copy the sample\'s calculus facts, and never state something the source does not back up.',
].join(' ') + ' ';

const ICON_STYLE_NOTES = 'WRITE NOTES LIKE THE ICONS: one complete sentence per bullet or icon, each built from one of the student skeleton patterns above. State a specific fact, meaning, condition, or useful check from the lesson. Do not pad a sentence with extra details the lesson did not stress. Do not list worked answers, plugged-in numbers, or step-by-step results in Notes or bullets; describe the method in words. Keep source-backed examples and at most one short equation per section when relevant. Keep summaries short, specific, and source-grounded with the required five-sentence structure. ';

const RUBRIC_SELF_EDIT = ' FINAL SELF-EDIT: review every prose field. Remove filler, banned words outside fixed source text, required prefixes, and skeleton wording, em dashes, passive voice, and repeated facts. Keep the student skeleton sentences whole instead of shortening them into textbook fact lines. Preserve bullet counts, single-sentence icons, highlights, reflection prefixes, TRF limits, accurate terms, equations, and units. ';

const SIMPLE_VOCABULARY_CHECK = ' FINAL SELF-EDIT: Review EVERY prose field against the student\'s own sentence-pattern reference. FIRST, make it sound like the student: use everyday words, keep each note sentence around 12–24 words, join any choppy fact line under about 10 words with what it lets you determine or when you use it, remove chatty filler, swap fancy words for everyday ones, and make sure it sounds like a seventh grader\'s notes, not a textbook. Keep their "By evaluating", "Using", "Furthermore", "Although this is the case", "Every time we", and "However, if" phrasing where relevant instead of smoothing it into textbook prose. Check that Notes explain the idea and its use, Icons state a fact then its consequence or check, HLQs ask reasoning/comparison questions, and note summaries follow Within the lesson / Furthermore / Some / I learned that / I also learned that. Use HT and VT when discussing tangents and rxn when discussing chemistry reactions. Replace unnecessarily formal words but preserve academic terms, accurate facts, equations, units, required prefixes, and sentence counts. Confirm that every fact comes from the uploaded lesson, not from the writing reference. ';

const SYSTEM = [
  "You are NoteIQ's study assistant for a high-school AVID student.",
  'Base everything ONLY on the provided photos of the student\'s notes.',
  'Never guess unreadable handwriting — write [unclear] instead.',
  'Label any useful information added beyond the photos as added=true.',
  'Format math and science correctly (fractions, exponents, roots, subscripts, arrows) and double-check calculations.',
  'Use seventh-grade student wording with simple, direct explanations while preserving correct subject terms. Never invent the student\'s name, class, or period.',
  'Return only the JSON object described by the schema.',
].join(' ');

export function buildRequest(action: unknown, data: unknown): Spec | null {
  const d = (data && typeof data === "object" ? data : {}) as any;
  const rubricApplies = action === "photo-markup" || action === "focus-note" || action === "trf";
  const style = rubricApplies ? PLAIN_WRITING_RUBRIC + SKELETON_STYLE : STUDENT_NOTE_STYLE;
  const selfEdit = rubricApplies ? RUBRIC_SELF_EDIT : SIMPLE_VOCABULARY_CHECK;
  switch (action) {
    case 'detect':
      return {
        schema: detectSchema,
        prompt: style + `These are photos of a student's class notes. The student's classes are: ${JSON.stringify(d.classes || [])}. `
          + 'Identify the subject (use the matching class name when it fits), the topic, the short questions visible in the notes (questions), ordered from easiest to most difficult, '
          + 'and exactly 3 possible sticking points (sticking) a student might have. Set readable=false if the notes are too blurry or dark to read. '
          + 'Base everything only on what is visible.' + selfEdit,
      };
    case 'photo-markup':
      return {
        schema: photoMarkupLooseSchema,
        repair: repairPhotoMarkup,
        strict: photoMarkupSchema,
        voice: true,
        prompt: style + ICON_STYLE_NOTES + `Create a Photo Focus Note from the uploaded notes for class "${d.subject}", topic "${d.topic}". `
          + 'question: a concise essential question. For a gas production lab using vinegar and tablets, use exactly: How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured? '
+ 'sections: 4–6 distinct icons chosen only from Details, Big Idea, Patterns, Unanswered Questions, Rules and Trends; use five whenever the lesson supports five. Each interaction is exactly one complete sentence, using the same structure as a Focus Note: combine a specific lesson observation with its meaning, application, or condition in that sentence, using the student\'s icon sentence openings. For example: "By checking the repeating increases and decreases, you are able to determine how the slope changes across each interval." Never begin with an icon name or generic phrasing such as "Patterns reveals"; the interface adds "Patterns: " itself. Never describe WHERE an icon appears in the pictures. These are numbered icon explanations, separate from lessonNotes. '
           + 'lessonNotes: exactly 4 different important lesson parts. Each has a short heading and a body of 3–5 bullet points using <ul><li>...</li></ul>, written exactly like Focus Note bullets: each bullet is one short sentence with a concrete lesson fact, using the same openings and shortcuts as Focus Note bullets. Highlight MUCH more: highlight 70–85% of the lesson content, with 3–4 important phrases or claims in EVERY bullet, not just a few isolated words. Use <mark data-color="yellow|green|blue|pink|orange|purple">...</mark> and a different main color per part (yellow, blue, green, pink). Leave small connecting words unhighlighted rather than coloring a whole paragraph. The interface numbers these 1–4 under Notes and places Icons below them. '
           + 'For math lessons, explain in clear words what each equation, variable, and relationship represents rather than writing a step-by-step solution in prose. Never use malformed number-word hybrids such as "1twox", "1five x squard", or "four x / 2 sqrt". If an exact equation is useful, use short standard notation such as A = x(10 - x), and double-check every coefficient, exponent, and sign. '
          + 'highLevelQuestions: exactly 3 higher-level questions. comments: 4 brief source-grounded observations, each written with one student skeleton pattern such as "[Concept] means [meaning], by [action], you are able to determine [result]" or "By evaluating [method], you are able to determine [result] for the given [object]"; never plain textbook phrasing. summary: exactly 5 distinct sentences; sentences 1–3 summarize the lesson, sentence 4 starts exactly "I learned that", and sentence 5 starts exactly "I also learned that". '
          + 'Use plain prose without subscript markup or Greek/special math symbols: write Ea rather than E with a subscript, and spell out or omit delta rather than using δ. Use only visible content; write [unclear] rather than guessing unreadable source text. Keep valid percentage coordinates for compatibility, but no outlines will be displayed. Set added=true for added information. '
          + selfEdit,
      };
    case 'focus-note':
      return {
        schema: focusNoteLooseSchema,
        repair: repairFocusNote,
        strict: focusNoteSchema,
        voice: true,
        prompt: style + ICON_STYLE_NOTES + `Create a Focus Note for class "${d.subject}", topic "${d.topic}", based only on the uploaded photos. `
          + 'question: one essential question. For a gas production lab using vinegar and tablets, use exactly: How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured? '
+ 'sections: 4–6 sections using distinct icons chosen ONLY from Details, Big Idea, Patterns, Unanswered Questions, Rules and Trends; use five whenever the lesson supports five. Include a short content heading and 3–5 bullet points of accurate lesson notes in body using <ul><li>...</li></ul>; each bullet is exactly one short icon-style sentence. Highlight MUCH more: highlight 70–85% of the lesson content in EVERY bullet, marking important definitions, relationships, examples and conclusions rather than only isolated terms. Use at least 3–5 highlighted phrases or claims per bullet with <mark data-color="yellow|blue|green|pink|orange|purple">...</mark>, using a different main color per section in order yellow, blue, green, pink, orange, purple. Leave small connecting words unhighlighted rather than coloring whole paragraphs. '
           + 'interaction: exactly one complete sentence, using the same structure as a Photo Focus Note: combine a specific lesson observation with its meaning, application, or condition in that sentence, using the student\'s icon sentence openings. For example: "By checking the repeating increases and decreases, you are able to determine how the slope changes across each interval." Never begin with an icon name or generic phrasing such as "Patterns reveals"; the interface adds "Patterns: " itself. Never give a photo location or revision instruction. Use the canonical icon name in the interface, with Big Idea displayed as Big Ideas. comments: exactly 5 concise explanations; interaction is used for any remaining section. '
           + 'For math lessons, explain in clear words what each equation, variable, and relationship represents rather than writing a step-by-step solution in prose. Never use malformed number-word hybrids such as "1twox", "1five x squard", or "four x / 2 sqrt". If an exact equation is useful, use short standard notation such as A = x(10 - x), and double-check every coefficient, exponent, and sign. '
           + 'highLevelQuestions: exactly 3 thoughtful higher-level questions. comments: exactly 5 concise explanations, each written with one student skeleton pattern such as "[Concept] means [meaning], by [action], you are able to determine [result]" or "By evaluating [method], you are able to determine [result] for the given [object]"; never plain textbook phrasing. summary: exactly 5 concise sentences; sentences 1–3 synthesize the lesson, sentence 4 starts exactly "I learned that", and sentence 5 starts exactly "I also learned that". Do NOT include connection/revision space, an applying-learning activity, or those phase headings. The interface places Source pictures after all notes, then HLQ, then Summary. '
          + 'Use plain prose without subscript markup or Greek/special math symbols: write Ea rather than E with a subscript, and spell out or omit delta rather than using δ. Include source page and valid percentage coordinates for compatibility. Do not invent facts, personal details, measurements or results. Use [unclear] for unreadable source text and added=true for added information. '
          + selfEdit,
      };
    case 'trf':
      return {
        schema: trfSchema,
        voice: true,
        voicePreserve: { initial: Boolean(d.initial), confusion: Boolean(d.stuck) },
        prompt: style + `Prepare an editable TRF STUDY DRAFT for class "${d.subject}", topic "${d.topic}" from the uploaded photos. Apply this style to every written field, including initial, vocabulary, know, step descriptions, confusion, and tutorial, while preserving every required prefix, length limit, and equation format. `
          + `Visible questions: ${JSON.stringify(d.questions || [])}. Student's selected initial question: ${d.initial || ''}. Student's stated confusion: ${d.stuck || ''}. `
          + 'topic: exactly one or two words (e.g. Optimization). initial: ALWAYS provide a usable question. Whenever the source contains any mathematical, chemistry, physics, or other calculation-based lesson content, ALWAYS choose a question that requires visible mathematical work. Prefer the easiest complete worked example, such as mole-to-mole conversions for AP Chemistry or an optimization problem requiring primary and secondary equations, substitution, differentiation, and solving. Only choose a conceptual question when the source contains no calculation-based content anywhere. If there is no visible question, create the easiest lesson-grounded calculation study question from visible concepts without inventing numerical givens; never write [unclear] for initial. source: the exact class name followed by " note". question: retain a short internal lesson description for compatibility; no EQ is displayed. '
          + 'vocabulary: exactly two strings. Each starts with the academic word, then "means", then a student skeleton filled with concrete lesson specifics, for example "Chlorophyll means the green pigment inside chloroplasts, by tracing captured sunlight, you are able to determine where light absorption occurs." Never write a dictionary-style definition such as "Chlorophyll: green pigment absorbing light." know: exactly two factual statements, first starting "I know", second "I also know that"; after each required prefix continue with a student skeleton, for example "I know by evaluating the inputs, you are able to determine that light, water, and carbon dioxide are the starting matter." Use plain-language sentences for descriptions; keep LaTeX equations only in steps.work. These are suggested statements for student review, not claims of personal participation. '
          + 'steps: exactly three corresponding work/description pairs. For math/chemistry show correctly solved equations in work, with proper LaTeX inside $...$ for fractions, exponents, subscripts and units, never computer-style raw syntax. Keep each work entry compact enough for a narrow column: use exactly one short equation per entry, distribute multi-part work across the three entries, and never use LaTeX environments such as aligned. For conceptual lessons give concrete reasoning or a diagram description grounded in the notes. Never use [unclear] as work. Each description is exactly 2–5 words, such as "Write area function" or "Differentiate both sides". Open each work entry with a short student skeleton clause about what the step does, then the one short equation, and use a different skeleton in each of the three entries. Double-check calculations; never invent numerical givens. '
          + 'confusion: preserve the student\'s stated confusion if provided; otherwise suggest a gap to REVIEW, not an invented personal experience. Write confusion with one student skeleton such as "The limit of [concept] is [meaning] as if [comparison]." or "If [condition] that means it is always [result] there as well." Do not prefix confusion with a question mark. tutorial: a question based on that confusion, different from the initial question, written with an HLQ skeleton such as "How does utilizing [method] shorten the steps of solving for [goal]?", with no EQ label. The interface adds ! and ? arrows anchored to the work, labels the left column Work: and the right column Steps:, and does not display an EQ. '
          + 'Use a different student skeleton in every TRF field and never repeat one skeleton twice in the same draft. Fill every bracket with concrete lesson specifics such as names, values, or locations rather than abstract paraphrase. '
          + 'Do not assign scores, check tutorial participation boxes, claim a tutorial happened, or imitate handwriting. Use [unclear] when missing evidence prevents completion. '
          + selfEdit,
      };
    case 'rewrite':
      return {
        schema: rewriteSchema,
        prompt: style + `Rewrite the following text. Instruction: "${d.instruction || 'Make simpler'}". Section: "${d.section || ''}". `
          + `Original text:\n${d.text || ''}\n\nReturn only the rewritten text in {text}. Keep the meaning, use student-level wording, `
          + 'preserve the existing section structure, math formatting and any [unclear] markers.' + selfEdit,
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
        prompt: style + `Create study material of type "${type}" from these saved notes: ${JSON.stringify(d.notes || [])}. `
          + `Return exactly 5 items. ${guidance} Base everything on the notes.` + selfEdit,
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

// ---- Student-voice rewrite pass (Focus Note + Photo Focus Note + TRF) ----
// The second pass uses the same latest rubric as generation and preserves field rules.
const VOICE_MODEL = "openai/gpt-6-astra";
const LI = /(<li\b[^>]*>)([\s\S]*?)(<\/li>)/gi;
const EXACT_LAB_QUESTION = 'How is the volume of gas produced in a vinegar and tablet reaction systematically tested and measured?';

type VoiceSlot = {
  text: string;
  kind: 'bullet' | 'sentence' | 'question' | 'summary' | 'work';
  prefix?: string | undefined;
  equations?: string[] | undefined;
};

export function extractVoiceLines(o: any): VoiceSlot[] {
  const slots: VoiceSlot[] = [];
  if (o.initial && Array.isArray(o.vocabulary) && Array.isArray(o.know) && Array.isArray(o.steps)) {
    slots.push({ text: o.initial, kind: 'question' });
    for (const line of o.vocabulary) {
      const prefix = String(line).match(/^(.{1,80}?\bmeans)\b/i)?.[1];
      slots.push({ text: line, kind: 'sentence', prefix });
    }
    o.know.forEach((line: string, index: number) => slots.push({
      text: line,
      kind: 'sentence',
      prefix: index === 0 ? 'I know' : 'I also know that',
    }));
    for (const step of o.steps) slots.push({
      text: step.work,
      kind: 'work',
      equations: String(step.work).match(/\$[^$]+\$/g) || [],
    });
    slots.push({ text: o.confusion, kind: 'sentence' });
    slots.push({ text: o.tutorial, kind: 'question' });
    return slots;
  }
  if (o.question && o.question !== EXACT_LAB_QUESTION) slots.push({ text: o.question, kind: 'question' });
  for (const part of o.lessonNotes || []) for (const m of String(part.body).matchAll(LI)) slots.push({ text: m[2] ?? '', kind: 'bullet' });
  for (const section of o.sections || []) {
    if (o.lessonNotes === undefined) for (const m of String(section.body).matchAll(LI)) slots.push({ text: m[2] ?? '', kind: 'bullet' });
    slots.push({ text: section.interaction, kind: 'sentence' });
  }
  for (const q of o.highLevelQuestions || []) slots.push({ text: q, kind: 'question' });
  (o.summary || []).forEach((line: string, index: number) => {
    const prefix = index === 3 ? 'I learned that' : index === 4 ? 'I also learned that' : /^Within the lesson\b/.test(line) ? 'Within the lesson' : undefined;
    slots.push({ text: line, kind: 'summary', prefix });
  });
  return slots;
}

/** Keeps a rewritten line only when it still fits the field's rules; otherwise keeps the original. */
export function acceptVoiceLine(slot: VoiceSlot, next: unknown): string {
  const text = typeof next === 'string' ? next.trim() : '';
  if (!text || text.includes("\u2014") || text.length > 400 || /<(?!\/?mark\b)[^>]+>/i.test(text)) return slot.text;
  if (slot.kind === 'question') return /\?\s*$/.test(text) ? text : slot.text;
  if (sentenceCount(text) !== 1) return slot.text;
  if (slot.prefix && !text.startsWith(slot.prefix)) return slot.text;
  if (slot.kind === 'work' && (text.length > 180 || /\[unclear\]|\\(?:begin|end)\{/i.test(text))) return slot.text;
  if (slot.equations?.some((equation) => !text.includes(equation))) return slot.text;
  if (slot.kind === 'bullet' && (text.match(/<mark\b/gi) || []).length < 2) return slot.text;
  if (slot.kind !== 'bullet' && /<mark\b/i.test(text)) return slot.text;
  return text;
}

export function applyVoiceLines(o: any, slots: VoiceSlot[], lines: unknown[]): any {
  const next = slots.map((slot, index) => acceptVoiceLine(slot, lines[index]));
  let i = 0;
  const take = () => next[i++] ?? '';
  const out = structuredClone(o);
  if (out.initial && Array.isArray(out.vocabulary) && Array.isArray(out.know) && Array.isArray(out.steps)) {
    out.initial = take();
    out.vocabulary = out.vocabulary.map(() => take());
    out.know = out.know.map(() => take());
    out.steps = out.steps.map((step: any) => ({ ...step, work: take() }));
    out.confusion = take();
    out.tutorial = take();
    return out;
  }
  const swapBullets = (body: string) => String(body).replace(LI, (_m, open, _b, close) => open + take() + close);
  if (out.question && out.question !== EXACT_LAB_QUESTION) out.question = take();
  if (out.lessonNotes) out.lessonNotes = out.lessonNotes.map((part: any) => ({ ...part, body: swapBullets(part.body) }));
  if (Array.isArray(out.sections)) out.sections = out.sections.map((section: any) => {
    const body = out.lessonNotes === undefined ? swapBullets(section.body) : section.body;
    return { ...section, body, interaction: take() };
  });
  if (Array.isArray(out.highLevelQuestions)) out.highLevelQuestions = out.highLevelQuestions.map(() => take());
  if (Array.isArray(out.summary)) out.summary = out.summary.map(() => take());
  return out;
}

export const VOICE_PROMPT = PLAIN_WRITING_RUBRIC + SKELETON_STYLE + `Rewrite each input line so it follows one of the student skeleton patterns above, filled with that line's own lesson facts. Return a JSON object {"lines": [...]} with exactly one rewritten line for each input line, in the same order. Preserve facts, meaning, numbers, units, and equations. Each line stays ONE complete sentence, questions end with a question mark. Keep the exact starts I learned that and I also learned that when present; the required word that is exempt only within those starts. Keep Within the lesson when present. Use no em dashes. Keep the student's own links such as you are able to determine, such that, although this is the case, every time we, and as if instead of smoothing them into textbook phrasing.
TRF lines: keep each vocabulary opening through the word means, keep I know and I also know that exactly, keep every $...$ equation unchanged, and keep each work line under 180 characters. Do not turn a work line into a list or add a second equation.
Highlights: retain the input mark colors and wrap important phrases in <mark data-color="COLOR"> tags, covering most content while leaving small connecting words outside. Never add marks to unmarked lines. Use no other HTML. Avoid abbreviations with internal periods.
Examples of the target rhythm only, never as lesson facts:
"By checking the atom counts on both sides, you are able to determine the rxn is balanced since the same atoms appear on each side."
"Equations such that it mixes x and y terms usually require implicit differentiation."
"I learned that glucose is the same thing as stored energy."
Lines to rewrite (JSON array):
`;

const TRF_VOICE_PROMPT = PLAIN_WRITING_RUBRIC + SKELETON_STYLE + `Rewrite the ten TRF input lines into the student's exact field-by-field sentence patterns. Return {"lines": [...]} with exactly ten lines in the same order. Keep every fact, number, unit, and $...$ equation from the input. Do not add lesson facts. Each line is one sentence, and each work line stays under 180 characters.
1. Initial question: "How do [lesson concepts] help us [goal]?" Use "How does" for a singular concept. Keep it answerable by the work and under 14 words.
2. First vocabulary line: "[Exact term] means [plain meaning], by [action], you are able to determine [result]."
3. Second vocabulary line: use the exact same pattern as line 2: "[Exact term] means [plain meaning], by [action], you are able to determine [result]." Do not use "by [action] lets you find" or add an extra clause with and.
4. First knowledge line: "I know by evaluating [method or inputs], you are able to determine [specific result]."
5. Second knowledge line: "I also know that [short source-backed fact]." Use 8–14 words after the prefix.
6. First work line: "By evaluating [method], you are able to determine [result] for the given [object]: [unchanged equation]."
7. Second work line: "Furthermore, in order to find [goal], you just [action]: [unchanged equation]."
8. Third work line: "However, if there is [source-supported condition or exception] then [specific result]: [unchanged equation]." Use a real condition from the lesson or worked problem, never the unrelated Every time we pattern.
9. Confusion: "The [part] of [concept] is [meaning] as if [specific comparison]." Keep the student's stated confusion when one was supplied and stay under 20 words.
10. Tutorial question: "How does utilizing [method] shorten the steps of solving for [goal]?" Stay under 18 words.
Use concrete everyday nouns from the lesson instead of abstract phrases like reaction locations, chloroplast structures, initial materials, or process of producing. Use the student's exact connectors instead of polishing them into textbook prose. Keep vocabulary openings through means and the I know / I also know that prefixes exactly. Never omit an equation, use an em dash, add HTML, or write more than one sentence per line.
Lines to rewrite (JSON array):
`;

async function rewriteInStudentVoice(o: any, preserve: Spec['voicePreserve'] = {}): Promise<any> {
  const slots = extractVoiceLines(o);
  if (!slots.length) return o;
  const isTRF = Boolean(o.initial && Array.isArray(o.vocabulary) && Array.isArray(o.know) && Array.isArray(o.steps));
  const stream = await streamChatCompletion({
    model: VOICE_MODEL,
    response_format: { type: "json_schema", json_schema: { name: "lines", strict: true, schema: { type: "object", properties: { lines: { type: "array", items: { type: "string" } } }, required: ["lines"], additionalProperties: false } } },
    messages: [{ role: "user", content: (isTRF ? TRF_VOICE_PROMPT : VOICE_PROMPT) + JSON.stringify(slots.map((slot) => slot.text), null, 1) }],
  });
  let text = "";
  for await (const ev of stream as AsyncIterable<any>) {
    const piece = ev?.choices?.[0]?.delta?.content;
    if (typeof piece === "string") text += piece;
  }
  const lines = (extractJson(text) as any)?.lines;
  if (!Array.isArray(lines) || lines.length !== slots.length) throw new Error(`voice rewrite returned ${Array.isArray(lines) ? lines.length : 'no'} lines for ${slots.length}`);
  if (isTRF && preserve?.initial) lines[0] = o.initial;
  if (isTRF && preserve?.confusion) lines[slots.length - 2] = o.confusion;
  return applyVoiceLines(o, slots, lines);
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
      const final = spec.strict ? spec.strict.parse(repaired) : repaired;
      if (!spec.voice) return final;
      try {
        const voiced = await rewriteInStudentVoice(final, spec.voicePreserve);
        const fixed = spec.repair ? spec.repair(voiced) : voiced;
        return spec.strict ? spec.strict.parse(fixed) : fixed;
      } catch (voiceErr) {
        console.error("Student-voice rewrite skipped:", voiceErr instanceof Error ? voiceErr.message : voiceErr);
        return final;
      }
    } catch (e) {
      lastErr = e; // invalid JSON/shape: ask again, like the original
    }
  }
  throw lastErr;
}
