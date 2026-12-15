# El rol de lectura de objetos de planes no incluye listado, borrado ni creación.
locals {
  object_roles = {
    create   = ["storage.objects.create"]
    read     = ["storage.objects.get"]
    metadata = ["storage.buckets.get"]
  }
  paths = {
    plan_write = { op = "plan", role = "create", files = ["plan.bin", "receipt.json"] }
    apply_read = { op = "apply", role = "read", files = ["plan.bin", "receipt.json"] }
    consume    = { op = "apply", role = "create", files = ["used"] }
  }
  plan_prefixes = [for root in ["bootstrap", "hosting", "activation"] :
    "projects/_/buckets/${google_storage_bucket.plans.name}/objects/ixbalam/v1/${root}/"
  ]
}

resource "google_project_iam_custom_role" "plans" {
  for_each    = local.object_roles
  project     = local.project
  role_id     = "ixbalamPlans${title(each.key)}"
  title       = "Ixbalam plans ${each.key}"
  permissions = each.value
  depends_on  = [google_project_service.admin]
}

resource "google_storage_bucket_iam_member" "objects" {
  for_each   = local.paths
  bucket     = google_storage_bucket.plans.name
  member     = local.members[each.value.op]
  role       = "projects/${local.project}/roles/${google_project_iam_custom_role.plans[each.value.role].role_id}"
  depends_on = [google_service_account.infra]
  condition {
    title = "ixbalam_${each.key}"
    expression = join(" && ", [
      "(${join(" || ", [for prefix in local.plan_prefixes : "resource.name.startsWith('${prefix}')"])})",
      "(${join(" || ", [for file in each.value.files : "resource.name.endsWith('/1/${file}')"])})"
    ])
  }
}

resource "google_storage_bucket_iam_member" "metadata" {
  for_each   = local.owners
  bucket     = google_storage_bucket.plans.name
  member     = local.members[each.key]
  role       = "projects/${local.project}/roles/${google_project_iam_custom_role.plans["metadata"].role_id}"
  depends_on = [google_service_account.infra]
}

# Tras comprobar el proyecto web y su bucket, la misma identidad de arranque
# podrá otorgar acceso al segundo estado, sin acceso al publicador de Firebase.
variable "verified_web" {
  type    = object({ id = string, number = string })
  default = null
  validation {
    condition = var.verified_web == null ? true : (
      can(regex("^ixbalam-studio(-[a-z0-9-]+)?$", var.verified_web.id)) &&
      can(regex("^[1-9][0-9]{0,18}$", var.verified_web.number)) &&
      var.verified_web.number != var.admin_number && var.verified_web.id != var.admin_id
    )
    error_message = "Identificá exclusivamente el destino web verificado de Ixbalam."
  }
}

data "google_project" "web" {
  count      = var.verified_web == null ? 0 : 1
  project_id = var.verified_web.id
  lifecycle {
    postcondition {
      condition     = tostring(self.number) == var.verified_web.number && self.project_id == var.verified_web.id
      error_message = "El número del proyecto web no corresponde."
    }
  }
}

module "hosting_access" {
  count      = var.verified_web == null ? 0 : 1
  source     = "./state-access"
  project    = data.google_project.web[0].project_id
  bucket     = "ixbalam-tf-${var.verified_web.number}"
  root       = "hosting"
  members    = local.members
  depends_on = [google_service_account.infra]
}
