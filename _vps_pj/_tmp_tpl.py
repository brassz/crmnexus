# -*- coding: utf-8 -*-
import paramiko
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect("212.85.19.210", username="root", password="Brunera3484#", timeout=20)
stdin, stdout, stderr = client.exec_command(
    r"""
grep -rn -E 'templates|cobranca/run|message-templates' /opt/crmnexus/backend/src/presentation/routes/ --include='*.ts' | head -40
echo '---'
grep -n -E 'async list|templates|getCobranca' /opt/crmnexus/backend/src/application/services/cobranca-dispatch.service.ts | head -30
echo '---FAB---'
grep -n -E 'template|instance|companies' /opt/crmnexus/frontend/src/components/whatsapp/CobrancaTemplateDialog.tsx 2>/dev/null | head -40
""",
    timeout=20,
)
print(stdout.read().decode("utf-8", errors="replace")[:6000])
client.close()
