# Staging environment
region                     = "us-east-1"
instance_type              = "t3.medium"
instance_count             = 2
enable_deletion_protection = false
enable_backups             = true
log_level                  = "info"
allowed_cidrs              = ["10.0.0.0/8"]
enable_monitoring          = true
tags = {
  team = "core"
  env  = "staging"
}
