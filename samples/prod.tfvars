# Production environment
region                     = "us-west-2"
instance_type              = "t3.large"
instance_count             = 4
enable_deletion_protection = true
enable_backups             = true
allowed_cidrs              = ["10.0.0.0/16"]
multi_az                   = true
tags = {
  team = "core"
  env  = "prod"
}
