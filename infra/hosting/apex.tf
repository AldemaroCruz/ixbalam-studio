# Se autoriza solamente el dominio raíz del sitio activo.
variable "enable_apex" {
  type        = bool
  default     = false
  description = "Asociar ixbalam.studio sin esperar la delegación del tráfico."
}

resource "google_firebase_hosting_custom_domain" "apex" {
  count                 = var.enable_apex ? 1 : 0
  provider              = google-beta
  project               = var.project_id
  site_id               = google_firebase_hosting_site.landing.site_id
  custom_domain         = "ixbalam.studio"
  deletion_policy       = "PREVENT"
  wait_dns_verification = false

  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = var.enable_deploy && var.project_id == "ixbalam-studio-1496864160"
      error_message = "La asociación requiere la identidad habilitada y el sitio exacto de Ixbalam Studio."
    }
  }
}
