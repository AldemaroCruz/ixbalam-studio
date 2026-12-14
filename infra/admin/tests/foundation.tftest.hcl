mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "111111111111" }
  }
}

variables {
  admin_id     = "ixbalam-admin-example"
  admin_number = "111111111111"
}

run "private_buckets" {
  command = plan
  assert {
    condition = alltrue([for b in [google_storage_bucket.state, google_storage_bucket.plans] :
      b.location == "US-CENTRAL1" && b.public_access_prevention == "enforced" &&
      b.uniform_bucket_level_access && !b.force_destroy && b.deletion_policy == "PREVENT"
    ])
    error_message = "Los buckets deben quedar aislados, privados y protegidos."
  }
  assert {
    condition = (
      google_storage_bucket.state.name != google_storage_bucket.plans.name &&
      google_storage_bucket.state.versioning[0].enabled && !google_storage_bucket.plans.versioning[0].enabled &&
      tonumber(one(google_storage_bucket.plans.soft_delete_policy).retention_duration_seconds) == 0 &&
      one(one(google_storage_bucket.plans.lifecycle_rule).action).type == "Delete" &&
      one(one(google_storage_bucket.plans.lifecycle_rule).condition).age == 1
    )
    error_message = "Solo el estado conserva versiones. Los planes deben expirar."
  }
}

run "independent_trust" {
  command = plan
  assert {
    condition = (
      length(google_service_account.infra) == 2 &&
      length(google_iam_workload_identity_pool.infra) == 2 &&
      length(google_iam_workload_identity_pool_provider.github) == 2 &&
      alltrue([for op, p in google_iam_workload_identity_pool_provider.github :
        p.workload_identity_pool_id == "ixbalam-infra-${op}" &&
        google_service_account.infra[op].account_id == "ixbalam-infra-${op}" &&
        google_service_account_iam_member.federated[op].role == "roles/iam.workloadIdentityUser" &&
        p.oidc[0].issuer_uri == "https://token.actions.githubusercontent.com" &&
        one(p.oidc[0].allowed_audiences) == "https://iam.googleapis.com/projects/111111111111/locations/global/workloadIdentityPools/ixbalam-infra-${op}/providers/github" &&
        strcontains(p.attribute_condition, "assertion.environment == 'infra-${op}'") &&
        strcontains(p.attribute_condition, "assertion.actor_id == '25622607'") &&
        strcontains(p.attribute_condition, "assertion.repository_id == '1496864160'") &&
        strcontains(p.attribute_condition, "assertion.workflow_sha == assertion.sha") &&
        strcontains(p.attribute_condition, "assertion.run_attempt == '1'") &&
        strcontains(p.attribute_condition, "assertion.ref == 'refs/heads/main'") &&
        strcontains(p.attribute_condition, "assertion.event_name == 'workflow_dispatch'") &&
        strcontains(p.attribute_condition, "assertion.runner_environment == 'github-hosted'") &&
        strcontains(p.attribute_condition, "assertion.workflow_ref == 'AldemaroCruz/ixbalam-studio/.github/workflows/infra.yml@refs/heads/main'")
      ])
    )
    error_message = "La confianza debe estar limitada al workflow, actor y entorno de cada operación."
  }
}

run "conditional_objects" {
  command = plan
  assert {
    condition = (
      length(module.hosting_access) == 0 && length(google_storage_bucket_iam_member.objects) == 3 &&
      toset(google_project_iam_custom_role.plans["create"].permissions) == toset(["storage.objects.create"]) &&
      toset(google_project_iam_custom_role.plans["read"].permissions) == toset(["storage.objects.get"]) &&
      alltrue([for k, binding in google_storage_bucket_iam_member.objects :
        strcontains(one(binding.condition).expression, "/ixbalam/v1/bootstrap/") &&
        strcontains(one(binding.condition).expression, "/ixbalam/v1/hosting/") &&
        strcontains(one(binding.condition).expression, "/ixbalam/v1/activation/") &&
        strcontains(one(binding.condition).expression, "/1/used") == (k == "consume") &&
        strcontains(one(binding.condition).expression, "/1/plan.bin") == (k != "consume") &&
        strcontains(one(binding.condition).expression, "/1/receipt.json") == (k != "consume")
      ])
    )
    error_message = "Cada fase requiere una ruta exacta y consumo separado del binario."
  }
}

run "separate_web_state" {
  command = plan
  variables {
    verified_web = { id = "ixbalam-studio-example", number = "222222222222" }
  }
  override_data {
    target = data.google_project.web[0]
    values = { number = "222222222222" }
  }
  assert {
    condition     = length(module.hosting_access) == 1
    error_message = "Solo un destino web verificado recibe permisos de estado."
  }
}

run "reject_shared_project" {
  command = plan
  variables {
    verified_web = { id = "ixbalam-studio-example", number = "111111111111" }
  }
  expect_failures = [var.verified_web]
}
