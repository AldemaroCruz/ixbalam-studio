run "repository_identity" {
  command = plan
  assert {
    condition     = output.repo_id == "1496864160" && output.mapping["attribute.repository_id"] == "assertion.repository_id" && output.mapping["google.subject"] == "assertion.repository_id"
    error_message = "El principal debe usar el ID inmutable del repositorio verificado."
  }
}

run "exact_github_conditions" {
  command = plan
  assert {
    condition = output.condition == join(" && ", [
      "assertion.repository_owner_id == '25622607'",
      "assertion.repository_id == '1496864160'",
      "assertion.repository == 'AldemaroCruz/ixbalam-studio'",
      "assertion.actor_id == '25622607'",
      "assertion.run_attempt == '1'",
      "assertion.ref_type == 'branch'",
      "assertion.ref == 'refs/heads/main'",
      "assertion.environment == 'production'",
      "assertion.event_name == 'workflow_dispatch'",
      "assertion.workflow_ref == 'AldemaroCruz/ixbalam-studio/.github/workflows/ixbalam.yml@refs/heads/main'",
      "assertion.workflow_sha == assertion.sha",
      "assertion.runner_environment == 'github-hosted'"
    ])
    error_message = "La condición federada debe coincidir con el flujo de publicación revisado."
  }
}

run "only_hosting" {
  command = plan
  assert {
    condition     = toset(output.permissions) == toset(["firebasehosting.sites.get", "firebasehosting.sites.update"])
    error_message = "El publicador no debe recibir otros permisos de proyecto."
  }
}
