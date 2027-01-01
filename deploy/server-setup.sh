#!/usr/bin/env bash
# Prepares a fresh Ubuntu LTS server. Run once as root: sudo bash server-setup.sh
# Installs Docker from Docker's own repository, opens only 22, 80 and 443, switches on automatic security updates,
# adds swap, and creates the user "deploy", who signs in with the same SSH key as you. Safe to run again.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run it with sudo"; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "this script is for Ubuntu, this is $ID"; exit 1; }
keys=$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)/.ssh/authorized_keys
[ -s "$keys" ] || { echo "no SSH key in $keys: add one first, or you would lock yourself out"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy ca-certificates curl ufw unattended-upgrades openssl

install -d -m 755 /etc/apt/keyrings
curl -fsSL --retry 3 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
apt-get update -q
apt-get install -qy docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
touch /home/deploy/.ssh/authorized_keys
while read -r k; do case "$k" in ssh-*|ecdsa-*|sk-*) grep -qxF "$k" /home/deploy/.ssh/authorized_keys || echo "$k" >> /home/deploy/.ssh/authorized_keys;; esac; done < "$keys"
[ -s /home/deploy/.ssh/authorized_keys ] || { echo "could not copy a key from $keys"; exit 1; }
chown deploy:deploy /home/deploy/.ssh/authorized_keys; chmod 600 /home/deploy/.ssh/authorized_keys
install -d -m 750 -o deploy -g deploy /opt/aquora

install -d -m 755 /etc/ssh/sshd_config.d
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/10-aquora.conf
sshd -t; systemctl reload ssh
ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443; ufw --force enable
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
if [ -z "$(swapon --show)" ]; then
  fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
echo "server ready: sign in as deploy from now on"
