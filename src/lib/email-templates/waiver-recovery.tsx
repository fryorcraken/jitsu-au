import * as React from "react";

import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Text,
} from "@react-email/components";

interface WaiverRecoveryEmailProps {
  siteName: string;
  siteUrl: string;
  name: string;
  /** A prefilled waiver link carrying proof that the reader opened this email. */
  waiverUrl: string;
}

/**
 * Sent when the public waiver form names an email that already has a club
 * record. The proof link lets the account owner continue without handing that
 * authority to whoever typed the address into the public form.
 */
export const WaiverRecoveryEmail = ({
  siteName,
  siteUrl,
  name,
  waiverUrl,
}: WaiverRecoveryEmailProps) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>Continue your {siteName} waiver</Preview>
    <Body style={main}>
      <Container style={container}>
        <Heading style={h1}>Continue your waiver</Heading>
        <Text style={text}>
          Hi {name || "there"}, this email already has a club record at{" "}
          <Link href={siteUrl} style={link}>
            <strong>{siteName}</strong>
          </Link>
          . Use the button below to continue signing your waiver.
        </Text>
        <Button style={button} href={waiverUrl}>
          Continue my waiver
        </Button>
        <Text style={text}>
          This extra step keeps someone else from filing a waiver against your club record. If you
          did not try to sign, you can ignore this email.
        </Text>
        <Text style={footer}>
          You&apos;re receiving this because this address was entered on the {siteName} waiver form.
        </Text>
      </Container>
    </Body>
  </Html>
);

export default WaiverRecoveryEmail;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, sans-serif" };
const container = { padding: "20px 25px" };
const h1 = {
  fontSize: "22px",
  fontWeight: "bold" as const,
  color: "#008eaa",
  margin: "0 0 20px",
};
const text = {
  fontSize: "14px",
  color: "#55575d",
  lineHeight: "1.5",
  margin: "0 0 25px",
};
const link = { color: "inherit", textDecoration: "underline" };
const button = {
  backgroundColor: "#008eaa",
  color: "#ffffff",
  fontSize: "14px",
  borderRadius: "8px",
  padding: "12px 20px",
  textDecoration: "none",
};
const footer = { fontSize: "12px", color: "#999999", margin: "30px 0 0" };
