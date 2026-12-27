import { createFileRoute } from "@tanstack/react-router";

// rev.71: webhook dos bancos. URL: /api/webhook/banco/<id da integração>/<token secreto>
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export const Route = createFileRoute("/api/webhook/banco/$id/$token")({
  server: {
    handlers: {
      POST: async ({ params, request }) => {
        try {
          const { receberWebhook, LIMITE_WEBHOOK } = await import("@/lib/webhook.server");
          const tamanho = Number(request.headers.get("content-length") || 0);
          if (tamanho > LIMITE_WEBHOOK) return json(413, { erro: "corpo grande demais" });
          const texto = await request.text();
          if (texto.length > LIMITE_WEBHOOK) return json(413, { erro: "corpo grande demais" });
          const id = Number(params.id);
          if (!Number.isInteger(id) || id <= 0) return json(401, { erro: "não autorizado" });
          const r = await receberWebhook(id, String(params.token ?? "").slice(0, 200), texto);
          return json(r.status, r.corpo);
        } catch {
          // sem detalhes na resposta nem no log (o corpo pode ter dados do pagador)
          return json(500, { erro: "falha ao processar" });
        }
      },
      GET: async () => json(405, { erro: "use POST" }),
    },
  },
});
