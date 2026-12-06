/**
 * The languages Krnl's code graph reads, and the tree-sitter queries that pull out definitions and references.
 *
 * Capture names:
 * - `@def.<kind>` the whole definition, with `@name` its name and optional `@owner` the type a method belongs to
 *   (Go receivers). `@scope.<name>` marks a container that only qualifies names inside it (Rust `impl`).
 * - `@ref.call` a plain call, `@ref.member` a call on an object or module (`a.b()`), `@ref.inherits`, `@ref.implements`, `@ref.type` a name used at that point.
 * - `@import` an import specifier, as written.
 */
export type Grammar = "typescript" | "tsx" | "javascript" | "python" | "go" | "rust" | "java" | "c_sharp"

export type NodeKind = "file" | "class" | "interface" | "type" | "function" | "method"

export const SYMBOL_KINDS = ["class", "interface", "type", "function", "method"] as const satisfies readonly NodeKind[]

export type RefKind = "call" | "member" | "inherits" | "implements" | "type"

const EXTENSIONS = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".cs": "c_sharp",
} as const satisfies { [ext: string]: Grammar }

export const LANGUAGE_NAMES = {
  typescript: "TypeScript",
  tsx: "TypeScript (TSX)",
  javascript: "JavaScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  java: "Java",
  c_sharp: "C#",
} as const satisfies { [K in Grammar]: string }

export function grammarFor(path: string): Grammar | undefined {
  const dot = path.lastIndexOf(".")

  if (dot < 0) return undefined
  const ext = path.slice(dot).toLowerCase()

  return ext in EXTENSIONS ? EXTENSIONS[ext as keyof typeof EXTENSIONS] : undefined
}

const TS_COMMON = `
(function_declaration name: (identifier) @name) @def.function
(generator_function_declaration name: (identifier) @name) @def.function
(method_definition name: (property_identifier) @name) @def.method
(lexical_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @def.function
(variable_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @def.function
(call_expression function: (identifier) @ref.call)
(call_expression function: (member_expression property: (property_identifier) @ref.member))
(new_expression constructor: (identifier) @ref.call)
(import_statement source: (string (string_fragment) @import))
(export_statement source: (string (string_fragment) @import))
(call_expression function: (import) arguments: (arguments (string (string_fragment) @import)))
`

const TYPESCRIPT = `${TS_COMMON}
(class_declaration name: (type_identifier) @name) @def.class
(abstract_class_declaration name: (type_identifier) @name) @def.class
(interface_declaration name: (type_identifier) @name) @def.interface
(type_alias_declaration name: (type_identifier) @name) @def.type
(enum_declaration name: (identifier) @name) @def.type
(abstract_method_signature name: (property_identifier) @name) @def.method
(extends_clause value: (identifier) @ref.inherits)
(extends_type_clause type: (type_identifier) @ref.inherits)
(implements_clause (type_identifier) @ref.implements)
(type_annotation (type_identifier) @ref.type)
(type_arguments (type_identifier) @ref.type)
`

const JAVASCRIPT = `${TS_COMMON}
(class_declaration name: (identifier) @name) @def.class
(class_heritage (identifier) @ref.inherits)
(call_expression function: (identifier) @_require arguments: (arguments (string (string_fragment) @import)) (#eq? @_require "require"))
`

const PYTHON = `
(function_definition name: (identifier) @name) @def.function
(class_definition name: (identifier) @name) @def.class
(class_definition superclasses: (argument_list (identifier) @ref.inherits))
(class_definition superclasses: (argument_list (attribute attribute: (identifier) @ref.inherits)))
(call function: (identifier) @ref.call)
(call function: (attribute attribute: (identifier) @ref.member))
(import_statement name: (dotted_name) @import)
(import_statement name: (aliased_import name: (dotted_name) @import))
(import_from_statement module_name: (dotted_name) @import)
(import_from_statement module_name: (relative_import) @import)
(type (identifier) @ref.type)
`

const GO = `
(function_declaration name: (identifier) @name) @def.function
(method_declaration receiver: (parameter_list (parameter_declaration type: [(type_identifier) @owner (pointer_type (type_identifier) @owner)])) name: (field_identifier) @name) @def.method
(type_spec name: (type_identifier) @name type: (struct_type)) @def.class
(type_spec name: (type_identifier) @name type: (interface_type)) @def.interface
(type_spec name: (type_identifier) @name) @def.type
(call_expression function: (identifier) @ref.call)
(call_expression function: (selector_expression field: (field_identifier) @ref.member))
(composite_literal type: (type_identifier) @ref.call)
(field_declaration type: (type_identifier) @ref.type)
(parameter_declaration type: (type_identifier) @ref.type)
(import_spec path: (interpreted_string_literal) @import)
`

const RUST = `
(function_item name: (identifier) @name) @def.function
(function_signature_item name: (identifier) @name) @def.method
(struct_item name: (type_identifier) @name) @def.class
(enum_item name: (type_identifier) @name) @def.type
(union_item name: (type_identifier) @name) @def.type
(trait_item name: (type_identifier) @name) @def.interface
(type_item name: (type_identifier) @name) @def.type
(impl_item type: (type_identifier) @name) @scope.impl
(impl_item trait: (type_identifier) @ref.implements)
(call_expression function: (identifier) @ref.call)
(call_expression function: (field_expression field: (field_identifier) @ref.member))
(call_expression function: (scoped_identifier name: (identifier) @ref.member))
(struct_expression name: (type_identifier) @ref.call)
(use_declaration argument: (_) @import)
(mod_item name: (identifier) @import)
`

const JAVA = `
(class_declaration name: (identifier) @name) @def.class
(interface_declaration name: (identifier) @name) @def.interface
(enum_declaration name: (identifier) @name) @def.type
(method_declaration name: (identifier) @name) @def.method
(constructor_declaration name: (identifier) @name) @def.method
(method_invocation object: (_) name: (identifier) @ref.member)
(method_invocation !object name: (identifier) @ref.call)
(object_creation_expression type: (type_identifier) @ref.call)
(superclass (type_identifier) @ref.inherits)
(super_interfaces (type_list (type_identifier) @ref.implements))
(extends_interfaces (type_list (type_identifier) @ref.inherits))
(formal_parameter type: (type_identifier) @ref.type)
(field_declaration type: (type_identifier) @ref.type)
(import_declaration (scoped_identifier) @import)
`

const C_SHARP = `
(class_declaration name: (identifier) @name) @def.class
(struct_declaration name: (identifier) @name) @def.class
(record_declaration name: (identifier) @name) @def.class
(interface_declaration name: (identifier) @name) @def.interface
(enum_declaration name: (identifier) @name) @def.type
(method_declaration name: (identifier) @name) @def.method
(constructor_declaration name: (identifier) @name) @def.method
(invocation_expression function: (identifier) @ref.call)
(invocation_expression function: (member_access_expression name: (identifier) @ref.member))
(object_creation_expression type: (identifier) @ref.call)
(base_list (identifier) @ref.inherits)
(parameter type: (identifier) @ref.type)
(using_directive (qualified_name) @import)
(using_directive (identifier) @import)
`

export const QUERIES = {
  typescript: TYPESCRIPT,
  tsx: TYPESCRIPT,
  javascript: JAVASCRIPT,
  python: PYTHON,
  go: GO,
  rust: RUST,
  java: JAVA,
  c_sharp: C_SHARP,
} as const satisfies { [K in Grammar]: string }

/** Kinds whose definitions make `function` definitions inside them methods. */
export const CONTAINERS = new Set<string>(["class", "interface", "impl"])

const TEST_PATH =
  /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$|Tests?\.(java|cs)$/

export const isTestPath = (path: string) => TEST_PATH.test(path)

/** Languages whose code can call each other's symbols directly; links never cross families. */
export const FAMILY = {
  typescript: "js",
  tsx: "js",
  javascript: "js",
  python: "python",
  go: "go",
  rust: "rust",
  java: "jvm",
  c_sharp: "dotnet",
} as const satisfies { [K in Grammar]: string }
