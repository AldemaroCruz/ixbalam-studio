#!/usr/bin/env bash
# Validaciones sin ADC, sin backend remoto y sin apply. Ejecutar en un runner limpio.
set -euo pipefail
cd "$(dirname "$0")/.."
export CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1 TF_INPUT=0
# No mostrar valores de credenciales, ni siquiera al rechazar el entorno.
if [[ -n ${ACTIONS_ID_TOKEN_REQUEST_URL:-} || -n ${GOOGLE_APPLICATION_CREDENTIALS:-} ||
      -n ${GOOGLE_CREDENTIALS:-} || -n ${GOOGLE_OAUTH_ACCESS_TOKEN:-} ||
      -f "$HOME/.config/gcloud/application_default_credentials.json" ]]; then
  echo 'Se requiere un runner sin OIDC ni credenciales de Google.' >&2
  exit 1
fi
test "$(terraform version -json | jq -r .terraform_version)" = "$(cat .terraform-version)"
printf 'Terraform %s · fmt -check -recursive\n' "$(cat .terraform-version)"
terraform fmt -check -recursive
for dir in modules/trust bootstrap hosting admin; do
  printf '::group::Terraform %s\n' "$dir"
  terraform -chdir="$dir" init -backend=false -input=false -lockfile=readonly -no-color
  terraform -chdir="$dir" validate -no-color
  terraform -chdir="$dir" test -no-color
  echo '::endgroup::'
done
