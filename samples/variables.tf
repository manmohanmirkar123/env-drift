# Variable declarations for the root module.
# Env Drift cross-checks every *.tfvars in this folder against these.

variable "project_name" {
  description = "Name of the project — REQUIRED (no default)."
  type        = string
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "instance_type" {
  type    = string
  default = "t3.small"
}

variable "instance_count" {
  type    = number
  default = 1
}

variable "enable_deletion_protection" {
  type    = bool
  default = false
}

variable "enable_backups" {
  type    = bool
  default = false
}

variable "enable_monitoring" {
  type    = bool
  default = false
}

variable "log_level" {
  type    = string
  default = "info"
}

variable "allowed_cidrs" {
  type    = list(string)
  default = []
}

variable "multi_az" {
  type    = bool
  default = false
}

variable "tags" {
  type    = map(string)
  default = {}
}
