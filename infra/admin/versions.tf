terraform {
  required_version = "= 1.17.3"

  # El bucket inicial se proporciona desde una vía administrativa ya autorizada.
  # Ninguno de los buckets que crea esta raíz puede ser su propio backend.
  backend "gcs" {
    prefix = "ixbalam/terraform/admin"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "= 8.12.0"
    }
  }
}
