// VS Code 拡張の配るファイル（.vsix）を作る。.vsix は ZIP で、extension/ の下に拡張のファイル、一番上に
// 拡張の説明（extension.vsixmanifest）と拡張子ごとの種類（[Content_Types].xml）が入る。
// 公式の道具（@vscode/vsce）は、オープンソースでない署名の部品を連れてくるので使わない。scripts/vscodePackage.ts が使う

import { writeZipSync } from "../engine/file/zip";
import { EXTENSION_NAME, extensionManifest, extensionNls, extensionReadme } from "./manifest";

export { EXTENSION_NAME };

const CONTENT_TYPES: Record<string, string> = {
  cjs: "application/octet-stream",
  js: "application/javascript",
  json: "application/json",
  md: "text/markdown",
  png: "image/png",
  txt: "text/plain",
  vsixmanifest: "text/xml",
};

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const contentTypes = () =>
  `<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${Object.entries(CONTENT_TYPES)
    .map(([ext, type]) => `<Default Extension=".${ext}" ContentType="${type}"/>`)
    .join("")}</Types>\n`;

function vsixManifest(version: string): string {
  const m = extensionManifest(version) as { publisher: string; engines: { vscode: string }; categories: string[] };
  const nls = extensionNls()["package.nls.json"]!;
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${EXTENSION_NAME}" Version="${escapeXml(version)}" Publisher="${escapeXml(m.publisher)}"/>
    <DisplayName>${escapeXml(nls["displayName"]!)}</DisplayName>
    <Description xml:space="preserve">${escapeXml(nls["description"]!)}</Description>
    <Categories>${escapeXml(m.categories.join(","))}</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${escapeXml(m.engines.vscode)}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
      <Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>
    </Properties>
    <License>extension/LICENSE.txt</License>
    <Icon>extension/icon.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true"/>
  </Assets>
</PackageManifest>
`;
}

/** ビルドしたもの・写すだけのもの（宣言・言葉・README はここで作る） */
export type VsixFiles = Record<"extension.cjs" | "frogel.js" | "icon.png" | "LICENSE.txt" | "NOTICE.txt", Uint8Array>;

export function buildVsix(version: string, files: VsixFiles, deflate?: (data: Uint8Array) => Uint8Array): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const text = (name: string, data: string) => ({ name, data: encoder.encode(data) });
  const json = (name: string, value: unknown) => text(`extension/${name}`, `${JSON.stringify(value, null, 2)}\n`);
  return writeZipSync(
    [
      text("extension.vsixmanifest", vsixManifest(version)),
      text("[Content_Types].xml", contentTypes()),
      json("package.json", extensionManifest(version)),
      ...Object.entries(extensionNls()).map(([name, nls]) => json(name, nls)),
      text("extension/README.md", extensionReadme()),
      ...Object.entries(files).map(([name, data]) => ({ name: `extension/${name}`, data })),
    ],
    deflate ? { deflate } : {},
  );
}
