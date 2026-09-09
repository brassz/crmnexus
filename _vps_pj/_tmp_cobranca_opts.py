# -*- coding: utf-8 -*-
import paramiko
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect("212.85.19.210", username="root", password="Brunera3484#", timeout=20)
stdin, stdout, stderr = client.exec_command(
    r"""
grep -n -E 'listTemplates|getTemplates|template|instance' /opt/crmnexus/backend/src/application/services/cobranca-dispatch.service.ts | head -50
echo '---ROUTES---'
grep -n -E 'cobranca|template|companies' /opt/crmnexus/backend/src/presentation/routes/*.ts 2>/dev/null | head -40
echo '---GET CONNECTED---'
sed -n '370,520p' /opt/crmnexus/backend/src/application/services/cobranca-dispatch.service.ts
""",
    timeout=20,
)
print(stdout.read().decode("utf-8", errors="replace")[:8000])
client.close()
