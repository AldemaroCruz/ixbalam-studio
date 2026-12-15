mock_provider "google" {}
mock_provider "google-beta" {}

variables {
  project_id     = "ixbalam-example-test"
  project_number = "222"
}
run "initially_disabled" {
  command = plan
  assert {
    condition     = google_iam_workload_identity_pool.github.project == var.project_number && google_iam_workload_identity_pool_provider.github.project == var.project_number && google_service_account.release.project == var.project_id
    error_message = "La federación debe usar el número del mismo proyecto web."
  }
  assert {
    condition     = google_service_account.release.disabled && google_iam_workload_identity_pool.github.disabled && google_iam_workload_identity_pool_provider.github.disabled
    error_message = "Las identidades de publicación deben empezar deshabilitadas."
  }
  assert {
    condition     = length(google_project_iam_member.hosting) == 0 && length(google_service_account_iam_member.federated) == 0 && output.production_variables == null
    error_message = "No se permiten permisos para GitHub al preparar la infraestructura."
  }
}
run "explicit_enable" {
  command = plan
  variables {
    enable_deploy = true
  }
  assert {
    condition     = length(google_project_iam_member.hosting) == 1 && length(google_service_account_iam_member.federated) == 1 && google_service_account_iam_member.federated[0].role == "roles/iam.workloadIdentityUser"
    error_message = "Revisá los enlaces IAM autorizados."
  }
  assert {
    condition     = google_iam_workload_identity_pool_provider.github.attribute_condition == module.trust.condition && google_iam_workload_identity_pool_provider.github.oidc[0].issuer_uri == "https://token.actions.githubusercontent.com"
    error_message = "El proveedor debe usar el emisor y las condiciones de confianza revisadas."
  }
  assert {
    condition     = toset(google_project_iam_custom_role.release.permissions) == toset(["firebasehosting.sites.get", "firebasehosting.sites.update"])
    error_message = "El rol solo debe permitir la lectura y actualización del sitio."
  }
}
