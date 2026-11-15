# =====================================================================
# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY
# HauntedCloud sample "The Manor" (easy)
# Story: a public web server runs with an over-privileged role that can
# read every S3 bucket. The app keeps its own assets bucket, but the same
# wildcard also reaches the bucket holding customer PII.
# Expected: 1 entry point, 1 crown jewel, 1 attack path (3 hops),
# choke point = the role's s3:* permission.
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

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.0.1.0/24"
  map_public_ip_on_launch = true
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

# HAUNTED DOOR: SSH and HTTP open to the whole internet
resource "aws_security_group" "web" {
  name   = "manor-web"
  vpc_id = aws_vpc.main.id

  ingress {
    description = "SSH from anywhere"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTP from anywhere"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_iam_role" "web" {
  name = "manor-web-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# SKELETON KEY: the web server's role can read ALL buckets
resource "aws_iam_role_policy" "web_s3" {
  name = "manor-web-s3"
  role = aws_iam_role.web.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "s3:*"
      Resource = "*"
    }]
  })
}

resource "aws_iam_instance_profile" "web" {
  name = "manor-web-profile"
  role = aws_iam_role.web.name
}

resource "aws_instance" "web" {
  ami                         = "ami-0123456789abcdef0"
  instance_type               = "t3.micro"
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.web.id]
  iam_instance_profile        = aws_iam_instance_profile.web.name
  associate_public_ip_address = true

  # IMDSv1 allowed: credentials are easy to steal after compromise
  metadata_options {
    http_tokens = "optional"
  }

  tags = { Name = "manor-web" }
}

# GOLDEN PUMPKIN: customer PII
resource "aws_s3_bucket" "customers" {
  bucket = "manor-customer-records-example"
  tags = {
    data_classification = "pii"
    environment         = "prod"
  }
}

# The app's own bucket: the web role legitimately reads it (declared as required access)
resource "aws_s3_bucket" "app_assets" {
  bucket = "manor-app-assets-example"
  tags = {
    purpose = "static-assets"
  }
}
# Logging exists, but without S3 data events: reading the bucket is invisible
resource "aws_cloudtrail" "main" {
  name                          = "manor-trail"
  s3_bucket_name                = "manor-trail-logs-example"
  include_global_service_events = true
  is_multi_region_trail         = false
}
