terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "= 8.12.0" }
  }
}

variable "project" { type = string }
variable "bucket" { type = string }
variable "root" {
  type = string
  validation {
    condition     = contains(["bootstrap", "hosting"], var.root)
    error_message = "Estado no autorizado."
  }
}
variable "members" { type = object({ plan = string, apply = string }) }

locals {
  base = "projects/_/buckets/${var.bucket}/objects/ixbalam/terraform/${var.root}/default"
  permissions = {
    project  = ["resourcemanager.projects.get"]
    metadata = ["storage.buckets.get", "storage.objects.list"]
    # init de GCS necesita poder crear el primer estado vacío. Reemplazarlo exige delete.
    initial = ["storage.objects.get", "storage.objects.create"]
    write   = ["storage.objects.get", "storage.objects.create", "storage.objects.delete"]
  }
  objects = {
    plan_state  = { op = "plan", role = "initial", suffix = ".tfstate" }
    apply_state = { op = "apply", role = "write", suffix = ".tfstate" }
    plan_lock   = { op = "plan", role = "write", suffix = ".tflock" }
    apply_lock  = { op = "apply", role = "write", suffix = ".tflock" }
  }
}

resource "google_project_iam_custom_role" "state" {
  for_each    = local.permissions
  project     = var.project
  role_id     = "ixbalamState${title(each.key)}"
  title       = "Ixbalam state ${each.key}"
  permissions = each.value
}

resource "google_project_iam_member" "project" {
  for_each = var.members
  project  = var.project
  member   = each.value
  role     = "projects/${var.project}/roles/${google_project_iam_custom_role.state["project"].role_id}"
}

resource "google_storage_bucket_iam_member" "metadata" {
  for_each = var.members
  bucket   = var.bucket
  member   = each.value
  role     = "projects/${var.project}/roles/${google_project_iam_custom_role.state["metadata"].role_id}"
}

resource "google_storage_bucket_iam_member" "state" {
  for_each = local.objects
  bucket   = var.bucket
  member   = var.members[each.value.op]
  role     = "projects/${var.project}/roles/${google_project_iam_custom_role.state[each.value.role].role_id}"
  condition {
    title      = "ixbalam_${var.root}_${each.key}"
    expression = "resource.name == '${local.base}${each.value.suffix}'"
  }
}
