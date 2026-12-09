import conventional from "@commitlint/config-conventional";

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
    "type-enum": [2, "always", [...conventional.rules["type-enum"][2], "merge"]],
  },
};
