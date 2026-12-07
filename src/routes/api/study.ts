import { createFileRoute } from "@tanstack/react-router";
import { GatewayError } from "@lovable.dev/ai-gateway";
import { buildRequest, runSpec, withinLimit } from "@/lib/study.server";

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/study")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try { body = await request.json(); } catch { body = null; }
        if (!body || typeof body !== "object")
          return json(400, { error: "The service could not read this request. Try fewer or smaller pages." });
        const { action, data, images } = body as Record<string, unknown>;
        const built = buildRequest(action, data);
        if (!built) return json(400, { error: "Unknown request." });
        if (!withinLimit()) return json(429, { error: "Daily limit reached — try again tomorrow." });
        try {
          return json(200, await runSpec(built, images));
        } catch (e) {
          console.error("study AI error", e);
          if (e instanceof GatewayError) {
            if (e.httpStatus === 429) return json(429, { error: "The AI is busy right now. Please wait a moment and try again." });
            if (e.httpStatus === 402) return json(402, { error: "AI credits have run out for this site. Please try again later." });
          }
          return json(502, { error: "The AI service returned an error. Please try again." });
        }
      },
    },
  },
});
