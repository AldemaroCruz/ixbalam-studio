mock_provider "google" {}

override_resource {
  target          = google_project.web
  override_during = plan
  values          = { number = "222" }
}

variables {
  project_id      = "ixbalam-studio-example"
  project_number  = "222"
  folder_id       = "333"
  billing_account = "000000-000000-000000"
  state_location  = "US-CENTRAL1"
}

run "private_state" {
  command = plan
  assert {
    condition     = google_storage_bucket.state.name == "ixbalam-tf-222" && google_storage_bucket.state.location == "US-CENTRAL1" && google_project.web.folder_id == "333" && !google_project.web.auto_create_network
    error_message = "El destino no corresponde al proyecto incorporado."
  }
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
