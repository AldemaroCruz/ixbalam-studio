# Identidad pública del repositorio verificada por GitHub. Sin proveedor externo.
locals {
  repo     = "AldemaroCruz/ixbalam-studio"
  repo_id  = "1496864160"
  owner_id = "25622607"
  ref      = "refs/heads/main"
  workflow = "${local.repo}/.github/workflows/ixbalam.yml@${local.ref}"
  conditions = [
    "assertion.repository_owner_id == '${local.owner_id}'",
    "assertion.repository_id == '${local.repo_id}'",
    "assertion.repository == '${local.repo}'",
    "assertion.actor_id == '25622607'",
    "assertion.run_attempt == '1'",
    "assertion.ref_type == 'branch'",
    "assertion.ref == '${local.ref}'",
    "assertion.environment == 'production'",
    "assertion.event_name == 'workflow_dispatch'",
    "assertion.workflow_ref == '${local.workflow}'",
    "assertion.workflow_sha == assertion.sha",
    "assertion.runner_environment == 'github-hosted'"
  ]
}

output "condition" {
  value = join(" && ", local.conditions)
}
output "repo_id" {
  value = local.repo_id
}
output "permissions" {
  value = ["firebasehosting.sites.get", "firebasehosting.sites.update"]
}
output "mapping" {
  value = {
    "google.subject"          = "assertion.repository_id"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.owner_id"      = "assertion.repository_owner_id"
    "attribute.ref"           = "assertion.ref"
    "attribute.environment"   = "assertion.environment"
    "attribute.event"         = "assertion.event_name"
    "attribute.workflow"      = "assertion.workflow_ref"
    "attribute.runner"        = "assertion.runner_environment"
  }
}
