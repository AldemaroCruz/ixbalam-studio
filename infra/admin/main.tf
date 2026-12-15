# Requiere una identidad de arranque externa a las dos identidades creadas aquí.
variable "admin_id" {
  type = string
  validation {
    condition     = can(regex("^ixbalam-admin-[a-z0-9-]*[a-z0-9]$", var.admin_id)) && length(var.admin_id) <= 30
    error_message = "Se requiere el proyecto administrativo exclusivo de Ixbalam."
  }
}

variable "admin_number" {
  type = string
  validation {
    condition     = can(regex("^[1-9][0-9]{0,18}$", var.admin_number))
    error_message = "Se requiere el número verificado del proyecto administrativo."
  }
}

provider "google" {
  project               = var.admin_id
  user_project_override = false
}

data "google_project" "admin" {
  project_id = var.admin_id
  lifecycle {
    postcondition {
      condition     = tostring(self.number) == var.admin_number && self.project_id == var.admin_id
      error_message = "El proyecto no coincide con el destino verificado."
    }
  }
}

locals {
  project  = data.google_project.admin.project_id
  owners   = toset(["plan", "apply"])
  issuer   = "https://token.actions.githubusercontent.com"
  workflow = "AldemaroCruz/ixbalam-studio/.github/workflows/infra.yml@refs/heads/main"
  audiences = { for op in local.owners : op =>
    "https://iam.googleapis.com/projects/${var.admin_number}/locations/global/workloadIdentityPools/ixbalam-infra-${op}/providers/github"
  }
  subjects = { for op in local.owners : op => "1496864160:infra-${op}" }
  # Los principales deben poder revisarse en el plan antes de crear las cuentas.
  emails  = { for op in local.owners : op => "ixbalam-infra-${op}@${local.project}.iam.gserviceaccount.com" }
  members = { for op in local.owners : op => "serviceAccount:${local.emails[op]}" }
}

resource "google_project_service" "admin" {
  for_each = toset([
    "iam.googleapis.com", "iamcredentials.googleapis.com", "sts.googleapis.com",
    "storage.googleapis.com", "cloudresourcemanager.googleapis.com", "cloudbilling.googleapis.com"
  ])
  project            = local.project
  service            = each.key
  disable_on_destroy = false
}

resource "google_storage_bucket" "state" {
  project                     = local.project
  name                        = "ixbalam-admin-tf-${var.admin_number}"
  location                    = "US-CENTRAL1"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  deletion_policy             = "PREVENT"
  versioning { enabled = true }
  lifecycle { prevent_destroy = true }
  depends_on = [google_project_service.admin]
}

resource "google_storage_bucket" "plans" {
  project                     = local.project
  name                        = "ixbalam-plans-${var.admin_number}"
  location                    = "US-CENTRAL1"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  deletion_policy             = "PREVENT"
  versioning { enabled = false }
  soft_delete_policy { retention_duration_seconds = 0 }
  lifecycle_rule {
    action { type = "Delete" }
    condition { age = 1 }
  }
  lifecycle { prevent_destroy = true }
  depends_on = [google_project_service.admin]
}

resource "google_service_account" "infra" {
  for_each   = local.owners
  project    = local.project
  account_id = "ixbalam-infra-${each.key}"
  disabled   = false
  depends_on = [google_project_service.admin]
}

resource "google_iam_workload_identity_pool" "infra" {
  for_each                  = local.owners
  project                   = var.admin_number
  workload_identity_pool_id = "ixbalam-infra-${each.key}"
  disabled                  = false
  depends_on                = [google_project_service.admin]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  for_each                           = local.owners
  project                            = var.admin_number
  workload_identity_pool_id          = google_iam_workload_identity_pool.infra[each.key].workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  disabled                           = false
  attribute_mapping = {
    "google.subject"          = "assertion.repository_id + ':' + assertion.environment"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.actor_id"      = "assertion.actor_id"
  }
  attribute_condition = join(" && ", [
    "assertion.repository_owner_id == '25622607'",
    "assertion.repository_id == '1496864160'",
    "assertion.repository == 'AldemaroCruz/ixbalam-studio'",
    "assertion.actor_id == '25622607'",
    "assertion.run_attempt == '1'",
    "assertion.event_name == 'workflow_dispatch'",
    "assertion.ref == 'refs/heads/main'",
    "assertion.ref_type == 'branch'",
    "assertion.workflow_ref == '${local.workflow}'",
    "assertion.workflow_sha == assertion.sha",
    "assertion.environment == 'infra-${each.key}'",
    "assertion.runner_environment == 'github-hosted'",
    "assertion.aud == '${local.audiences[each.key]}'"
  ])
  oidc {
    issuer_uri        = local.issuer
    allowed_audiences = [local.audiences[each.key]]
  }
}

resource "google_service_account_iam_member" "federated" {
  for_each           = local.owners
  service_account_id = "projects/${local.project}/serviceAccounts/${local.emails[each.key]}"
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/projects/${var.admin_number}/locations/global/workloadIdentityPools/ixbalam-infra-${each.key}/subject/${local.subjects[each.key]}"
  depends_on         = [google_iam_workload_identity_pool_provider.github, google_service_account.infra]
}

module "bootstrap_access" {
  source     = "./state-access"
  project    = local.project
  bucket     = google_storage_bucket.state.name
  root       = "bootstrap"
  members    = local.members
  depends_on = [google_project_service.admin, google_service_account.infra]
}
