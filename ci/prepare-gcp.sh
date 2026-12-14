#!/usr/bin/env bash
# Usar en Cloud Shell con un proyecto Firebase exclusivo de esta landing.
# Sin --apply solo muestra el plan. No crea el proyecto, el sitio ni registros DNS.
set -euo pipefail

if (( $# != 4 && $# != 5 )); then
  echo 'Uso: bash ci/prepare-gcp.sh PROJECT_ID OWNER/REPO OWNER_ID REPOSITORY_ID [--apply]' >&2
  exit 2
fi
project=$1
repo=$2
owner_id=$3
repo_id=$4
apply=false
if (( $# == 5 )); then
  [[ "$5" == '--apply' ]] || exit 2
  apply=true
fi
[[ "$project" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || { echo 'Revisá PROJECT_ID'; exit 2; }
[[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ ]] || { echo 'Revisá OWNER/REPO'; exit 2; }
[[ "$owner_id" =~ ^[1-9][0-9]*$ && "$repo_id" =~ ^[1-9][0-9]*$ ]] || { echo 'Se requieren los dos ID numéricos de GitHub'; exit 2; }
if [[ "$repo" != 'AldemaroCruz/ixbalam-studio' || "$owner_id" != 25622607 || "$repo_id" != 1496864160 ]]; then
  echo 'Identidad distinta del repositorio autorizado en ixbalam.yml' >&2
  exit 2
fi

pool=ixbalam-gh
provider=ixbalam-live
account=ixbalam-hosting
role=ixbalamHostingRelease
email="$account@$project.iam.gserviceaccount.com"
number=PROJECT_NUMBER
if "$apply"; then
  number=$(gcloud projects describe "$project" --format='value(projectNumber)')
  [[ "$number" =~ ^[0-9]+$ ]] || exit 1
fi
resource="projects/$number/locations/global/workloadIdentityPools/$pool"
workflow="$repo/.github/workflows/ixbalam.yml@refs/heads/main"
filter="assertion.repository_owner_id == '$owner_id' && assertion.repository_id == '$repo_id'"
filter+=" && assertion.repository == '$repo' && assertion.ref_type == 'branch'"
filter+=" && assertion.ref == 'refs/heads/main' && assertion.environment == 'production'"
filter+=" && assertion.event_name == 'workflow_dispatch' && assertion.workflow_ref == '$workflow'"
filter+=" && assertion.workflow_sha == assertion.sha && assertion.runner_environment == 'github-hosted'"
mapping='google.subject=assertion.repository_id,attribute.repository_id=assertion.repository_id,attribute.owner_id=assertion.repository_owner_id,attribute.ref=assertion.ref,attribute.environment=assertion.environment,attribute.event=assertion.event_name,attribute.workflow=assertion.workflow_ref,attribute.runner=assertion.runner_environment'

run() {
  if "$apply"; then
    gcloud "$@" --project="$project" --quiet
  else
    printf '%q ' gcloud "$@" --project="$project" --quiet
    printf '\n'
  fi
}
# Creación inicial. Si hay nombres en uso, detenerse antes de reutilizar identidades.
run services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com firebasehosting.googleapis.com
run iam service-accounts create "$account" --display-name="Ixbalam Hosting"
run iam roles create "$role" --title="Ixbalam Hosting Release" --stage=GA \
  --permissions=firebasehosting.sites.get,firebasehosting.sites.update
run iam workload-identity-pools create "$pool" --location=global --display-name="Ixbalam GitHub"
run iam workload-identity-pools providers create-oidc "$provider" --location=global \
  --workload-identity-pool="$pool" --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="$mapping" --attribute-condition="$filter"
run iam service-accounts add-iam-policy-binding "$email" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/$resource/attribute.repository_id/$repo_id" --condition=None
run projects add-iam-policy-binding "$project" --member="serviceAccount:$email" \
  --role="projects/$project/roles/$role" --condition=None
printf '\nGCP_DEPLOY_SERVICE_ACCOUNT=%s\nGCP_WORKLOAD_IDENTITY_PROVIDER=%s/providers/%s\n' "$email" "$resource" "$provider"
echo 'FIREBASE_SITE_ID se obtiene desde Hosting en la consola de Firebase.'
