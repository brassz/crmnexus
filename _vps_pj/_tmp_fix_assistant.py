# -*- coding: utf-8 -*-
import paramiko
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect("212.85.19.210", username="root", password="Brunera3484#", timeout=20)
sftp = client.open_sftp()
uploads = [
    (r"c:\Users\bruno\crmnexus\_vps_pj\info-assistant.service.ts", "/opt/crmnexus/backend/src/application/services/info-assistant.service.ts"),
    (r"c:\Users\bruno\crmnexus\_vps_pj\ollama.service.ts", "/opt/crmnexus/backend/src/infrastructure/ollama/ollama.service.ts"),
    (r"c:\Users\bruno\crmnexus\_vps_pj\index.ts", "/opt/crmnexus/backend/src/config/index.ts"),
    (r"c:\Users\bruno\crmnexus\_vps_pj\docker-compose.prod.yml", "/opt/crmnexus/docker-compose.prod.yml"),
]
for local, remote in uploads:
    with open(local, "rb") as f:
        data = f.read()
    with sftp.file(remote, "wb") as rf:
        rf.write(data)
    print("UPLOAD", remote.split("/")[-1], len(data))
sftp.close()
stdin, stdout, stderr = client.exec_command(
    r"""
sed -i 's/^OLLAMA_MODEL=.*/OLLAMA_MODEL=llama3.2:1b/' /opt/crmnexus/backend/.env.production
grep -q '^OLLAMA_MODEL=' /opt/crmnexus/backend/.env.production || echo 'OLLAMA_MODEL=llama3.2:1b' >> /opt/crmnexus/backend/.env.production
cd /opt/crmnexus && docker compose -f docker-compose.prod.yml up -d --build api
""",
    timeout=360,
)
print(stderr.read().decode("ascii", errors="replace")[-1800:])
client.close()
