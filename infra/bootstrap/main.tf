# Incorporar el proyecto vacío verificado, sin alterar la red ni la facturación.
provider "google" {
  user_project_override           = false
  add_terraform_attribution_label = false
}

variable "project_id" {
  type        = string
  description = "ID del proyecto web verificado antes del plan."
  validation {
    condition     = length(var.project_id) <= 30 && can(regex("^ixbalam-studio(-[a-z0-9-]*[a-z0-9])?$", var.project_id))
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
  type = string
  validation {
    condition     = can(regex("^[1-9][0-9]{0,18}$", var.folder_id))
    error_message = "Se requiere una carpeta exclusiva verificada."
  }
}

variable "project_number" {
  type = string
  validation {
    condition     = can(regex("^[1-9][0-9]{0,18}$", var.project_number))
    error_message = "Se requiere el número verificado del proyecto web."
  }
}

variable "state_location" {
  type        = string
  description = "Ubicación autorizada del bucket del estado de Terraform."
  validation {
    condition     = var.state_location == "US-CENTRAL1"
    error_message = "Seleccioná la región del estado antes del primer plan."
  }
}

import {
  to = google_project.web
  id = var.project_id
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
    postcondition {
      condition     = tostring(self.number) == var.project_number
      error_message = "El número importado no corresponde al proyecto verificado."
    }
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
  name                        = "ixbalam-tf-${var.project_number}"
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
