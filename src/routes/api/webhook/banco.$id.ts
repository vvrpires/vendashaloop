import { createFileRoute } from "@tanstack/react-router";

// rev.71: chamada sem o token na URL é recusada (401), sem dizer se a integração existe
const negar = () =>
  new Response(JSON.stringify({ erro: "não autorizado" }), {
    status: 401,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
export const Route = createFileRoute("/api/webhook/banco/$id")({
  server: { handlers: { POST: async () => negar(), GET: async () => negar() } },
});
