# Raíz de alta inicial. Solo se usa para un proyecto nuevo dedicado a la landing.
provider "google" {
  user_project_override = false
}

variable "project_id" {
  type        = string
  description = "ID globalmente único del proyecto nuevo de la web."
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Usá un ID de proyecto válido de 6 a 30 caracteres."
  }
}

variable "billing_account" {
  type      = string
  sensitive = true
  validation {
    condition     = can(regex("^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$", var.billing_account))
    error_message = "Indicá la cuenta de facturación autorizada."
  }
}

variable "folder_id" {
  type        = string
  default     = null
  description = "ID numérico de carpeta si el proyecto pertenece a una organización."
}

variable "state_location" {
  type        = string
  description = "Ubicación autorizada del bucket del estado de Terraform."
  validation {
    condition     = length(trimspace(var.state_location)) > 1
    error_message = "Seleccioná la región del estado antes del primer plan."
  }
}

resource "google_project" "web" {
  name                = "Ixbalam Studio Web"
  project_id          = var.project_id
  folder_id           = var.folder_id
  billing_account     = var.billing_account
  auto_create_network = false
  deletion_policy     = "PREVENT"
  labels              = { firebase = "enabled", workload = "ixbalam-web" }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_project_service" "initial" {
  for_each = toset([
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com"
  ])
  project            = google_project.web.project_id
  service            = each.key
  disable_on_destroy = false
}

resource "google_storage_bucket" "state" {
  project                     = google_project.web.project_id
  name                        = "ixbalam-tf-${google_project.web.number}"
  location                    = var.state_location
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  deletion_policy             = "PREVENT"

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
  depends_on = [google_project_service.initial]
}

output "state_bucket" {
  value = google_storage_bucket.state.name
}
output "project_id" {
  value = google_project.web.project_id
}
