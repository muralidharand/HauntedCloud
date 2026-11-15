# =====================================================================
# INTENTIONALLY VULNERABLE — FOR ANALYSIS ONLY — DO NOT APPLY
# HauntedCloud sample "The Possessed Lab" (hard)
# Story: a public chatbot whose agent can read customer data, a public
# web service running a known-vulnerable image, and a CI role that any
# GitHub repository can assume. Three independent ways in, no decoys.
# Expected: 3 entry points, 4 crown jewels, 6 attack paths
# (identity: 3, workload: 2, AI: 1). No single fix closes them all.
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

# Policy documents use literal ARNs (account 123456789012) on purpose: ARNs of
# new resources are unknown at plan time, and unknown values would hide the
# policy text from the plan file.

# =====================================================================
# AI family: public chatbot -> Bedrock agent -> tool role -> customer data
# =====================================================================

# GOLDEN PUMPKIN: customer records the agent's tools can read
resource "aws_s3_bucket" "customer_data" {
  bucket = "possessed-lab-customer-data-example"
  tags = {
    data_classification = "pii"
    environment         = "prod"
  }
}

# The agent's tool role: can read the whole customer bucket
resource "aws_iam_role" "agent_tools" {
  name = "lab-agent-tools-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "bedrock.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "agent_tools" {
  name = "lab-agent-tools-s3"
  role = aws_iam_role.agent_tools.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["s3:GetObject", "s3:ListBucket"]
      Resource = [
        "arn:aws:s3:::possessed-lab-customer-data-example",
        "arn:aws:s3:::possessed-lab-customer-data-example/*",
        "arn:aws:s3:::lab-support-kb-example",
        "arn:aws:s3:::lab-support-kb-example/*"
      ]
    }]
  })
}

# No guardrail: prompt injection can steer the agent's tools
resource "aws_bedrockagent_agent" "support" {
  agent_name                  = "lab-support-agent"
  agent_resource_role_arn     = aws_iam_role.agent_tools.arn
  foundation_model            = "anthropic.claude-3-haiku-20240307-v1:0"
  idle_session_ttl_in_seconds = 600
  instruction                 = "You are a support assistant. Answer customer questions and look up their records when asked."
}

# The role API Gateway uses to call the agent
resource "aws_iam_role" "chat_gateway" {
  name = "lab-chat-gateway-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "apigateway.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "chat_gateway" {
  name = "lab-chat-gateway-invoke"
  role = aws_iam_role.chat_gateway.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "bedrock:InvokeAgent"
      Resource = "*"
    }]
  })
}

# HAUNTED DOOR 1: public chat API, no authorizer
resource "aws_api_gateway_rest_api" "chat" {
  name = "lab-chat-api"
}

resource "aws_api_gateway_resource" "chat" {
  rest_api_id = aws_api_gateway_rest_api.chat.id
  parent_id   = aws_api_gateway_rest_api.chat.root_resource_id
  path_part   = "chat"
}

resource "aws_api_gateway_method" "chat" {
  rest_api_id   = aws_api_gateway_rest_api.chat.id
  resource_id   = aws_api_gateway_resource.chat.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "chat" {
  rest_api_id             = aws_api_gateway_rest_api.chat.id
  resource_id             = aws_api_gateway_resource.chat.id
  http_method             = aws_api_gateway_method.chat.http_method
  type                    = "AWS"
  integration_http_method = "POST"
  uri                     = "arn:aws:apigateway:us-east-1:bedrock-agent-runtime:path/agents/${aws_bedrockagent_agent.support.agent_id}/agentAliases/TSTALIASID/sessions/example/text"
  credentials             = aws_iam_role.chat_gateway.arn
}

# =====================================================================
# Workload family: public load balancer -> ECS service (known-vulnerable
# image) -> task role -> orders table and partner keys
# =====================================================================

resource "aws_vpc" "main" {
  cidr_block = "10.1.0.0/16"
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

resource "aws_subnet" "a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "us-east-1a"
}

resource "aws_subnet" "b" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.1.2.0/24"
  availability_zone = "us-east-1b"
}

# HAUNTED DOOR 2: HTTP open to the whole internet
resource "aws_security_group" "lb" {
  name   = "lab-lb"
  vpc_id = aws_vpc.main.id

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

resource "aws_security_group" "app" {
  name   = "lab-app"
  vpc_id = aws_vpc.main.id

  ingress {
    description     = "HTTP from the load balancer"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.lb.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_lb" "web" {
  name               = "lab-web"
  load_balancer_type = "application"
  internal           = false
  security_groups    = [aws_security_group.lb.id]
  subnets            = [aws_subnet.a.id, aws_subnet.b.id]
}

resource "aws_lb_target_group" "legacy" {
  name        = "lab-legacy"
  port        = 80
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.web.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.legacy.arn
  }
}

# GOLDEN PUMPKINS: orders (PII) and partner API keys
resource "aws_dynamodb_table" "orders" {
  name         = "lab-orders"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    data_classification = "pii"
    environment         = "prod"
  }
}

resource "aws_secretsmanager_secret" "partner_keys" {
  name = "lab/prod/partner-keys"
  tags = {
    data_classification = "secret"
    environment         = "prod"
  }
}

resource "aws_secretsmanager_secret_version" "partner_keys" {
  secret_id     = aws_secretsmanager_secret.partner_keys.id
  secret_string = "EXAMPLE-PARTNER-KEY-NOT-REAL"
}

# SKELETON KEY: the web service's task role can read orders and partner keys
resource "aws_iam_role" "task" {
  name = "lab-task-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "task" {
  name = "lab-task-data"
  role = aws_iam_role.task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:Scan"]
        Resource = "arn:aws:dynamodb:us-east-1:123456789012:table/lab-orders"
      },
      {
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = "arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-*"
      }
    ]
  })
}

resource "aws_ecs_cluster" "main" {
  name = "lab-cluster"
}

resource "aws_ecs_task_definition" "legacy" {
  family                   = "lab-legacy"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  task_role_arn            = aws_iam_role.task.arn

  # Image recorded by name and version only. It is never pulled or run.
  container_definitions = jsonencode([{
    name         = "legacy-webapp"
    image        = "example-registry/legacy-webapp:1.0.0"
    essential    = true
    portMappings = [{ containerPort = 80, protocol = "tcp" }]
  }])

  # Fake advisory marking the image as known-vulnerable (not a real CVE)
  tags = {
    scanner_finding = "EXAMPLE-CVE-0000-0001"
  }
}

resource "aws_ecs_service" "legacy" {
  name            = "lab-legacy"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.legacy.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets         = [aws_subnet.a.id, aws_subnet.b.id]
    security_groups = [aws_security_group.app.id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.legacy.arn
    container_name   = "legacy-webapp"
    container_port   = 80
  }
}

# =====================================================================
# Identity family: any GitHub repository -> CI role -> deploy role
# =====================================================================

# The agent's knowledge base: support articles, no customer data. The tool role legitimately reads it (required access).
resource "aws_s3_bucket" "support_kb" {
  bucket = "lab-support-kb-example"
  tags = {
    purpose = "support-articles"
  }
}
# Terraform state bucket: also holds credentials in state files
resource "aws_s3_bucket" "tf_state" {
  bucket = "possessed-lab-tf-state-example"
  tags = {
    data_classification = "secret"
    environment         = "prod"
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# HAUNTED DOOR 3: the trust policy accepts a token from ANY repository
# (wildcard sub claim). Anyone can run a workflow that assumes this role.
resource "aws_iam_role" "ci_deploy" {
  name = "lab-ci-deploy-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike   = { "token.actions.githubusercontent.com:sub" = "repo:*" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "ci_deploy" {
  name = "lab-ci-deploy-access"
  role = aws_iam_role.ci_deploy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:ListBucket"]
        Resource = ["arn:aws:s3:::possessed-lab-tf-state-example", "arn:aws:s3:::possessed-lab-tf-state-example/*"]
      },
      {
        Effect   = "Allow"
        Action   = "sts:AssumeRole"
        Resource = "arn:aws:iam::123456789012:role/lab-deploy-role"
      }
    ]
  })
}

# Second hop: the deploy role reads customer data and partner keys (not admin)
resource "aws_iam_role" "deploy" {
  name = "lab-deploy-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::123456789012:role/lab-ci-deploy-role" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "deploy" {
  name = "lab-deploy-data"
  role = aws_iam_role.deploy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:ListBucket"]
        Resource = ["arn:aws:s3:::possessed-lab-customer-data-example", "arn:aws:s3:::possessed-lab-customer-data-example/*"]
      },
      {
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = "arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-*"
      }
    ]
  })
}

# =====================================================================
# Logging: management events only. No GuardDuty, no honeytokens, no decoy
# users or canary buckets: nothing here would notice an intruder.
# =====================================================================
resource "aws_cloudtrail" "main" {
  name                          = "lab-trail"
  s3_bucket_name                = "possessed-lab-trail-logs-example"
  include_global_service_events = true
  is_multi_region_trail         = false
}
