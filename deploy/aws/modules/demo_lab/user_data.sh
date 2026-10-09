#!/bin/bash
# Demo lab instance: tools only. MiniStack, the shop and the agents are set up by demos/lab/lab.sh over SSM.
set -euxo pipefail
dnf install -y docker jq mariadb105 openssl
systemctl enable --now docker
curl -fsSL -o /usr/local/bin/kubectl https://dl.k8s.io/release/v1.31.4/bin/linux/amd64/kubectl
chmod +x /usr/local/bin/kubectl
curl -fsSL https://get.helm.sh/helm-v3.16.4-linux-amd64.tar.gz | tar -xz -C /tmp linux-amd64/helm
install /tmp/linux-amd64/helm /usr/local/bin/helm
mkdir -p /opt/lab
chmod 700 /opt/lab
