import { createFileRoute } from "@tanstack/react-router";
import { ConfigGate } from "@/components/config-gate";
import { BancoDados } from "@/components/banco-dados";

// rev.65: Gestão de TI › Banco de Dados (saiu de Configuração)
export const Route = createFileRoute("/_app/banco-dados")({
  component: () => (
    <ConfigGate>
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Banco de Dados</h1>
          <p className="text-sm text-muted">
            Modo de operação (Local ou Nuvem), backup portável e restauração.
          </p>
        </div>
        <BancoDados />
      </div>
    </ConfigGate>
  ),
});
