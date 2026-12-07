<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## NoteIQ migration
- The NoteIQ UI is a prebuilt Next.js static export in public/ (no frontend source was provided); `/` serves src/static/noteiq.html verbatim via a server GET handler. Why: rebuilding from minified bundles would lose fidelity.
- `/api/study` (src/routes/api/study.ts + src/lib/study.server.ts) uses shared writing guidance led by a "SIMPLE IS KEY" short-sentence rule across every generation action, adapting field-specific sentence templates to each tool while preserving schemas and repair logic, calling Gemini through the Lovable AI Gateway. Why: consistent student voice without changing output structures or requiring a Google key.
- Document rendering helpers live inside the migrated UI chunk; update the static HTML labels and CSS alongside it to keep hydration and exports consistent.
- TRF generation returns a study draft with rubric-constrained fields; scores and tutorial participation remain unfilled because they require observed classroom activity.
- Render TRF math with the bundled KaTeX and capture it as a typeset image in the browser; do not generate fake handwritten evidence.
- AI output schemas use homogeneous arrays with local validation for position-specific rules, because Gemini rejects tuple-style JSON Schema items arrays.
- Photo Focus Note lesson parts use one-sentence <ul><li> bullets like Focus Notes (repair converts paragraphs), because the user's AI checker flags paragraph prose.
- Photo Focus Note output separates icon explanations from lesson parts, and both Focus Note formats share strict icon-explanation validation so independent sentence counts and layout remain enforceable.
- Focus Note highlight repair enforces substantial word coverage per bullet or lesson part, not just mark counts; preserve source wording and distinct section colors so sparse AI highlighting cannot slip through.
- TRF Word export embeds the rendered form pages to preserve rubric borders and math placement exactly.
- TRF pages overlay editable fields and native typeset work on asset-backed template images; capture the whole pages for export, not the Work area separately, so both arrow markers stay visible.
