import { createFileRoute } from "@tanstack/react-router";

// rev.58: PDF da nota por link assinado (enviado pelo WhatsApp). Não precisa de login; vale 30 dias.
export const Route = createFileRoute("/api/nota/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const { pdfNotaPublica } = await import("@/lib/nfe.functions");
          const arquivo = await pdfNotaPublica({ data: { token: params.token } });
          if (!arquivo)
            return new Response("Link inválido ou vencido. Peça a nota de novo para a empresa.", {
              status: 404,
              headers: { "content-type": "text/plain; charset=utf-8" },
            });
          return new Response(Buffer.from(arquivo.base64, "base64"), {
            headers: {
              "content-type": "application/pdf",
              "content-disposition": `inline; filename="${arquivo.nome}"`,
              "cache-control": "private, no-store",
            },
          });
        } catch {
          return new Response("Não foi possível gerar o PDF da nota.", {
            status: 500,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
      },
    },
  },
});
