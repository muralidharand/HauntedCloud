# =====================================================================
# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY
# HauntedCloud sample "The Asylum" (medium)
# Story: a public function URL runs as a role that can pass any role to a
# new function. The patients' ward (admin role) holds the key to the
# production database password, and the database holds customer PII.
# Expected: 1 entry point, 2 crown jewels, 3 attack paths (all through
# the pass-role step from the function role to the admin role).
# =====================================================================

terraform {
  required_version = ">= 1.9.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.73.0"
    }
  }
}

# Fake credentials and skip flags so `terraform plan` never contacts AWS.
provider "aws" {
  region                      = "us-east-1"
  access_key                  = "AKIAEXAMPLEHAUNTED01"
  secret_key                  = "fake"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

# The role the public function runs as
resource "aws_iam_role" "fn" {
  name = "asylum-fn-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# SKELETON KEY (escalation): PassRole on any role + CreateFunction lets this
# role start a new function that runs as the admin role.
resource "aws_iam_role_policy" "fn_escalate" {
  name = "asylum-fn-escalate"
  role = aws_iam_role.fn.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "iam:PassRole"
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["lambda:CreateFunction", "lambda:InvokeFunction"]
        Resource = "*"
      }
    ]
  })
}

resource "aws_lambda_function" "api" {
  function_name = "asylum-api"
  role          = aws_iam_role.fn.arn
  handler       = "index.handler"
  runtime       = "nodejs20.x"
  # Code comes from S3 so no local file is needed. The object is never built.
  s3_bucket = "asylum-lambda-code-example"
  s3_key    = "api.zip"
}

# HAUNTED DOOR: anyone on the internet can call this function, no sign-in
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"
}

# THE WARD KEY: admin role that a new function can run as
resource "aws_iam_role" "admin" {
  name = "asylum-admin-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "admin" {
  name = "asylum-admin-all"
  role = aws_iam_role.admin.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "*"
      Resource = "*"
    }]
  })
}

# GOLDEN PUMPKIN 1: the production database password
resource "aws_secretsmanager_secret" "db_password" {
  name = "asylum/prod/db-password"
  tags = {
    data_classification = "secret"
    environment         = "prod"
  }
}

resource "aws_secretsmanager_secret_version" "db_password" {
  secret_id     = aws_secretsmanager_secret.db_password.id
  secret_string = "EXAMPLE-NOT-A-REAL-PASSWORD"
}

# GOLDEN PUMPKIN 2: customer PII (the password above opens this)
resource "aws_db_instance" "customers" {
  identifier          = "asylum-customers"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  username            = "app"
  password            = aws_secretsmanager_secret_version.db_password.secret_string
  publicly_accessible = false
  skip_final_snapshot = true

  tags = {
    data_classification = "pii"
    environment         = "prod"
  }
}

# Logging exists, but it records management events only. Nothing watches
# the database, and no data events are enabled.
resource "aws_cloudtrail" "main" {
  name                          = "asylum-trail"
  s3_bucket_name                = "asylum-trail-logs-example"
  include_global_service_events = true
  is_multi_region_trail         = false
}

# =====================================================================
# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY
# Demo door (added by the demo PR): a second public URL, for the "live"
# alias of the asylum function. No sign-in, so a new door opens onto the
# same function role and the same pass-role route to the admin role.
# =====================================================================

# NEW HAUNTED DOOR: a second unauthenticated URL on the same function
resource "aws_lambda_function_url" "live" {
  function_name      = aws_lambda_function.api.function_name
  qualifier          = "live"
  authorization_type = "NONE"
}
