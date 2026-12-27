import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { CarregandoGlobal } from "@/components/carregando";
import { getMarca } from "@/lib/vendas.functions";
import { imagemPadrao } from "@/lib/imagens-padrao";
import appCss from "../styles.css?url";

const FAVICON_VAZIO = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export const Route = createRootRoute({
  loader: () => getMarca(),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: loaderData?.tituloAba?.trim() || "" },
      { name: "theme-color", content: "#0d1520" },
    ],
    links: [
      { rel: "icon", href: loaderData?.favicon || imagemPadrao("favicon", loaderData) || FAVICON_VAZIO },
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap",
      },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
    ],
  }),
  component: () => (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <CarregandoGlobal />
        <Scripts />
      </body>
    </html>
  ),
});
