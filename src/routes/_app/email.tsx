import { createFileRoute } from "@tanstack/react-router";
import { ConfigGate } from "@/components/config-gate";
import { EmailConfig } from "@/components/email-config";

// rev.65: Gestão de TI › E-mail de Envio (saiu de Configuração)
export const Route = createFileRoute("/_app/email")({
  component: () => (
    <ConfigGate>
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">E-mail de Envio</h1>
          <p className="text-sm text-muted">Conta SMTP que envia as notas fiscais e avisos por e-mail.</p>
        </div>
        <EmailConfig />
      </div>
    </ConfigGate>
  ),
});
