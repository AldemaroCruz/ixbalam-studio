mock_provider "google" {}

variables {
  project_id      = "ixbalam-example-test"
  billing_account = "000000-000000-000000"
  state_location  = "US-CENTRAL1"
}

run "private_state" {
  command = plan
  assert {
    condition     = google_storage_bucket.state.public_access_prevention == "enforced" && google_storage_bucket.state.uniform_bucket_level_access && google_storage_bucket.state.versioning[0].enabled && !google_storage_bucket.state.force_destroy
    error_message = "El estado debe ser privado, versionado y protegido contra borrado."
  }
  assert {
    condition     = google_project.web.deletion_policy == "PREVENT" && google_storage_bucket.state.deletion_policy == "PREVENT"
    error_message = "Revisá la protección del proyecto y del bucket."
  }
}
run "reject_invalid_project" {
  command = plan
  variables {
    project_id = "ID inválido"
  }
  expect_failures = [var.project_id]
}
