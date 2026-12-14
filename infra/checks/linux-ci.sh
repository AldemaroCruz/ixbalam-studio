#!/usr/bin/env bash
# Solo para runner ubuntu-24.04 x86_64, con lectura de contents y sin OIDC.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Linux
test "$(uname -m)" = x86_64
test "$(cat .terraform-version)" = 1.17.3
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --max-time 120 \
  https://releases.hashicorp.com/terraform/1.17.3/terraform_1.17.3_linux_amd64.zip -o "$work/terraform.zip"
printf '%s  %s\n' c020da3e2b9e6ab1484119034bfe4233aa2b1669fc10e2455edded020ccd0510 "$work/terraform.zip" | sha256sum --check -
unzip -q "$work/terraform.zip" terraform -d "$work"
export PATH="$work:$PATH"
bash checks/ci.sh
