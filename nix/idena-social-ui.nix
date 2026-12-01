{
  lib,
  buildNpmPackage,
  nodejs_24,
  src,
}:

buildNpmPackage {
  pname = "idena-social-ui";
  version = "15.1.1";
  inherit src;

  nodejs = nodejs_24;
  npmDepsHash = "sha256-DMiDuQC1SoJLCn9TDVj2aXTfckx6yfS2TVu/6CZDU2E=";
  npmBuildScript = "build";

  env = {
    npm_config_audit = "false";
    npm_config_fund = "false";
  };

  installPhase = ''
    runHook preInstall
    mkdir -p "$out/share/idena-social"
    cp -R dist/. "$out/share/idena-social/"
    runHook postInstall
  '';

  meta = {
    description = "Pinned idena.social web UI embedded by IdenaAI";
    homepage = "https://github.com/N3CR0M4NC3R-dev/idena.social-ui";
    license = lib.licenses.mit;
    platforms = lib.platforms.linux;
  };
}
