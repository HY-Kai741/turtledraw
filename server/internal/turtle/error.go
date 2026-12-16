package turtle

import "fmt"

// Error is a player-facing turtle program error. It marshals to the
// `{ "error": { code, message, line, column } }` shape used by the protocol.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Line    int    `json:"line"`
	Column  int    `json:"column"`
}

func (e *Error) Error() string {
	return fmt.Sprintf("%s: %s (%d:%d)", e.Code, e.Message, e.Line, e.Column)
}

// Error codes defined by docs/turtle-language.md §5.
const (
	CodeParseError         = "PARSE_ERROR"
	CodeUnknownCommand     = "UNKNOWN_COMMAND"
	CodeInvalidArgument    = "INVALID_ARGUMENT"
	CodeTooManyCommands    = "TOO_MANY_COMMANDS"
	CodeStepLimit          = "STEP_LIMIT"
	CodeEmptyProgram       = "EMPTY_PROGRAM"
	CodeUnsupportedCommand = "UNSUPPORTED_COMMAND"
)

func errf(code string, line, col int, format string, a ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, a...), Line: line, Column: col}
}
