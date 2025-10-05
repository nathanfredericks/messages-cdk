import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as iam from "aws-cdk-lib/aws-iam";
import * as certificatemanager from "aws-cdk-lib/aws-certificatemanager";
import * as route53 from "aws-cdk-lib/aws-route53";

export class MessagesStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const table = new dynamodb.Table(this, "MessagesTable", {
      partitionKey: { name: "id", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const api = new apigateway.RestApi(this, "MessagesApi", {
      restApiName: "messages",
      deployOptions: {
        stageName: "default",
      },
      endpointConfiguration: {
        types: [apigateway.EndpointType.REGIONAL],
      },
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: apigateway.Cors.ALL_METHODS,
      },
    });

    const certificate = new certificatemanager.Certificate(
      this,
      "MessagesCertificate",
      {
        domainName: "messages.fredericks.app",
        validation: certificatemanager.CertificateValidation.fromDns(),
      },
    );

    const domainName = new apigateway.DomainName(this, "MessagesDomain", {
      domainName: "messages.fredericks.app",
      certificate: certificate,
      endpointType: apigateway.EndpointType.REGIONAL,
      securityPolicy: apigateway.SecurityPolicy.TLS_1_2,
    });

    domainName.addBasePathMapping(api, {
      basePath: "",
    });

    const apiRole = new iam.Role(this, "ApiGatewayDynamoDBRole", {
      assumedBy: new iam.ServicePrincipal("apigateway.amazonaws.com"),
    });

    table.grantReadWriteData(apiRole);

    const postIntegration = new apigateway.AwsIntegration({
      service: "dynamodb",
      action: "PutItem",
      options: {
        credentialsRole: apiRole,
        requestTemplates: {
          "application/json": `{
  "TableName": "${table.tableName}",
  "Item": {
    "id": {
      "S": "$context.requestId"
    },
    "created_at": {
      "S": "$context.requestTimeEpoch"
    },
    "message": {
      "S": "$input.path('$.message')"
    },
    "from": {
      "S": "$input.path('$.from')"
    }
  }
}`,
        },
        integrationResponses: [
          {
            statusCode: "201",
            responseTemplates: {
              "text/plain": "",
            },
          },
        ],
      },
    });

    api.root.addMethod("POST", postIntegration, {
      methodResponses: [{ statusCode: "201" }],
      apiKeyRequired: true,
    });

    const getIntegration = new apigateway.AwsIntegration({
      service: "dynamodb",
      action: "Scan",
      options: {
        credentialsRole: apiRole,
        requestTemplates: {
          "application/json": `{
  "TableName": "${table.tableName}"#if($input.params('after') != "" || $input.params('sender') != ""),
  "FilterExpression": "#if($input.params('after') != "")created_at > :after#end#if($input.params('after') != "" && $input.params('sender') != "") AND #end#if($input.params('sender') != "")#set($from = "from")$from = :sender#end",
  "ExpressionAttributeValues": {#if($input.params('after') != "")
    ":after": {
      "S": "$input.params('after')"
    }#end#if($input.params('after') != "" && $input.params('sender') != ""),#end#if($input.params('sender') != "")
    ":sender": {
      "S": "$input.params('sender')"
    }#end
  }#end
}`,
        },
        integrationResponses: [
          {
            statusCode: "200",
            responseTemplates: {
              "application/json": `#set($items = $input.path('$.Items'))
[
#foreach($item in $items)
  {
    "id": "$item.id.S",
    "created_at": "$item.created_at.S",
    "message": "$item.message.S",
    "from": "$item.from.S"
  }#if($foreach.hasNext),#end
#end
]`,
            },
          },
        ],
      },
    });

    api.root.addMethod("GET", getIntegration, {
      methodResponses: [{ statusCode: "200" }],
      apiKeyRequired: true,
      requestParameters: {
        "method.request.querystring.after": false,
        "method.request.querystring.sender": false,
      },
    });

    const apiKey = new apigateway.ApiKey(this, "MessagesApiKey", {
      apiKeyName: "messages",
    });

    const usagePlan = new apigateway.UsagePlan(this, "MessagesUsagePlan", {
      name: "messages",
    });

    usagePlan.addApiStage({
      api: api,
      stage: api.deploymentStage,
    });

    usagePlan.addApiKey(apiKey);

    new cdk.CfnOutput(this, "ApiUrl", {
      value: api.url,
      description: "Messages API URL",
    });

    new cdk.CfnOutput(this, "TableName", {
      value: table.tableName,
      description: "DynamoDB Table Name",
    });

    new cdk.CfnOutput(this, "ApiKeyId", {
      value: apiKey.keyId,
      description: "API Key ID",
    });

    new cdk.CfnOutput(this, "CustomDomainName", {
      value: domainName.domainNameAliasDomainName,
      description:
        "CloudFront distribution domain name (use for DNS CNAME/ALIAS)",
    });
  }
}
