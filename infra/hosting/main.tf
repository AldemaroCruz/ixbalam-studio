variable "project_id" {
  type        = string
  description = "El ID exacto del proyecto dedicado de bootstrap."
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Usá el ID del proyecto de la landing."
  }
}

variable "project_number" {
  description = "Número del mismo proyecto web verificado antes de operar sobre WIF."
  type        = string
  validation {
    condition     = can(regex("^[1-9][0-9]+$", var.project_number))
    error_message = "Usá el número del proyecto dedicado a Hosting."
  }
}

variable "enable_deploy" {
  description = "Habilitar WIF y los enlaces de IAM únicamente tras revisar main y production."
  type        = bool
  default     = false
}

provider "google" {
  project               = var.project_id
  user_project_override = false
}

provider "google-beta" {
  project               = var.project_id
  user_project_override = true
  billing_project       = var.project_id
}

module "trust" {
  source = "../modules/trust"
}

resource "google_project_service" "web" {
  for_each = toset([
    "iam.googleapis.com", "iamcredentials.googleapis.com", "sts.googleapis.com",
    "firebase.googleapis.com", "firebasehosting.googleapis.com"
  ])
  project            = var.project_id
  service            = each.key
  disable_on_destroy = false
}

resource "google_firebase_project" "web" {
  provider   = google-beta
  project    = var.project_id
  depends_on = [google_project_service.web]

  # El esquema de google-beta 8.12.0 no admite deletion_policy en este recurso.
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_firebase_hosting_site" "landing" {
  provider        = google-beta
  project         = google_firebase_project.web.project
  site_id         = var.project_id
  deletion_policy = "PREVENT"
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_service_account" "release" {
  project      = var.project_id
  account_id   = "ixbalam-hosting"
  display_name = "Ixbalam Hosting"
  disabled     = !var.enable_deploy
  depends_on   = [google_project_service.web]
}

resource "google_project_iam_custom_role" "release" {
  project     = var.project_id
  role_id     = "ixbalamHostingRelease"
  title       = "Ixbalam Hosting Release"
  permissions = module.trust.permissions
  stage       = "GA"
  depends_on  = [google_project_service.web]
}

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_number
  workload_identity_pool_id = "ixbalam-gh"
  display_name              = "Ixbalam GitHub"
  disabled                  = !var.enable_deploy
  depends_on                = [google_project_service.web]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_number
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "ixbalam-live"
  display_name                       = "Ixbalam live"
  disabled                           = !var.enable_deploy
  attribute_condition                = module.trust.condition
  attribute_mapping                  = module.trust.mapping
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "federated" {
  count              = var.enable_deploy ? 1 : 0
  service_account_id = google_service_account.release.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${module.trust.repo_id}"
  depends_on         = [google_iam_workload_identity_pool_provider.github]
}

resource "google_project_iam_member" "hosting" {
  count      = var.enable_deploy ? 1 : 0
  project    = var.project_id
  role       = google_project_iam_custom_role.release.name
  member     = "serviceAccount:${google_service_account.release.email}"
  depends_on = [google_firebase_hosting_site.landing]
}

output "production_variables" {
  description = "Valores para configurar en GitHub únicamente cuando se habilite el despliegue."
  value = var.enable_deploy ? {
    GCP_DEPLOY_SERVICE_ACCOUNT     = google_service_account.release.email
    GCP_WORKLOAD_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.github.name
    FIREBASE_SITE_ID               = google_firebase_hosting_site.landing.site_id
  } : null
}
