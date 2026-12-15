mock_provider "google" {}
mock_provider "google-beta" {}

variables {
  project_id     = "ixbalam-studio-1496864160"
  project_number = "222"
  enable_deploy  = true
}

run "apex_off_by_default" {
  command = plan
  assert {
    condition     = length(google_firebase_hosting_custom_domain.apex) == 0
    error_message = "El dominio requiere una fase explícita."
  }
}

run "only_apex" {
  command = plan
  variables {
    enable_apex = true
  }
  assert {
    condition = (
      length(google_firebase_hosting_custom_domain.apex) == 1 &&
      google_firebase_hosting_custom_domain.apex[0].custom_domain == "ixbalam.studio" &&
      google_firebase_hosting_custom_domain.apex[0].site_id == var.project_id &&
      google_firebase_hosting_custom_domain.apex[0].project == var.project_id &&
      google_firebase_hosting_custom_domain.apex[0].deletion_policy == "PREVENT" &&
      !google_firebase_hosting_custom_domain.apex[0].wait_dns_verification &&
      !google_service_account.release.disabled &&
      !google_iam_workload_identity_pool.github.disabled &&
      !google_iam_workload_identity_pool_provider.github.disabled &&
      length(google_project_iam_member.hosting) == 1 &&
      length(google_service_account_iam_member.federated) == 1
    )
    error_message = "Verificá la asociación raíz y la identidad activa de producción."
  }
}

run "reject_disabled_publisher" {
  command = plan
  variables {
    enable_deploy = false
    enable_apex   = true
  }
  expect_failures = [google_firebase_hosting_custom_domain.apex[0]]
}

run "reject_other_site" {
  command = plan
  variables {
    enable_apex = true
    project_id  = "ixbalam-studio-example"
  }
  expect_failures = [google_firebase_hosting_custom_domain.apex[0]]
}
