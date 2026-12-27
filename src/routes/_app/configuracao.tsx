import { createFileRoute, redirect } from "@tanstack/react-router";

// rev.66: Configuração virou Gestão de TI › Temas do Sistema (endereço antigo continua funcionando)
export const Route = createFileRoute("/_app/configuracao")({
  beforeLoad: () => {
    throw redirect({ to: "/temas-sistema" });
  },
});
