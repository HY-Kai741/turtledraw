package auth

// commonWeakPasswords is the built-in weak-password table consulted by
// ValidatePassword. All entries are lowercase; the check lowercases the
// candidate before lookup. The table intentionally holds well over the
// required 200 entries.
var commonWeakPasswords = func() map[string]struct{} {
	list := []string{
		"123456", "12345678", "123456789", "1234567890", "1234567",
		"password", "password1", "password12", "password123", "password1234",
		"qwerty", "qwerty1", "qwerty12", "qwerty123", "qwertyuiop",
		"abc123", "abcd1234", "abcdef", "abcdefg", "abcdefgh",
		"letmein", "letmein1", "letmein12", "letmein123", "welcome",
		"welcome1", "welcome12", "welcome123", "admin", "admin123",
		"iloveyou", "iloveyou1", "iloveyou12", "iloveyou123", "monkey",
		"monkey123", "dragon", "dragon123", "sunshine", "sunshine1",
		"princess", "princess1", "football", "football1", "baseball",
		"baseball1", "superman", "superman1", "batman", "batman123",
		"trustno1", "shadow", "shadow123", "master", "master123",
		"michael", "jennifer", "jordan", "jessica", "charlie",
		"88888888", "66666666", "00000000", "11111111", "22222222",
		"33333333", "44444444", "55555555", "77777777", "99999999",
		"qazwsx", "qazwsx123", "zaq12wsx", "1q2w3e4r", "1q2w3e4r5t",
		"1qaz2wsx", "q1w2e3r4", "123qwe", "123qweasd", "asdfghjkl",
		"zxcvbnm", "zxcvbnm123", "qweasdzxc", "qwe123", "asd123",
		"passw0rd", "p@ssw0rd", "p@ssword", "pa55word", "pass1234",
		"root", "toor", "guest", "guest123", "test",
		"test123", "test1234", "tester", "testing", "testing123",
		"changeme", "changeme1", "changeme123", "secret", "secret123",
		"default", "default123", "administrator", "administrator1", "adminadmin",
		"password!", "password1!", "password123!", "qwerty!", "abc123!",
		"hello", "hello123", "hello12345", "freedom", "freedom1",
		"whatever", "whatever1", "starwars", "starwars1", "computer",
		"computer1", "internet", "internet1", "samsung", "samsung1",
		"google", "google123", "facebook", "facebook1", "twitter",
		"instagram", "linkedin", "youtube", "youtube1", "pokemon",
		"pokemon1", "minecraft", "minecraft1", "naruto", "naruto123",
		"liverpool", "chelsea", "arsenal", "barcelona", "realmadrid",
		"manchester", "juventus", "milan", "acmilan", "cricket",
		"hockey", "soccer", "basketball", "tennis", "golf",
		"summer", "summer1", "summer2020", "summer2021", "summer2022",
		"winter", "winter1", "winter2020", "winter2021", "winter2022",
		"spring", "spring1", "spring2020", "spring2021", "spring2022",
		"autumn", "autumn1", "autumn2020", "autumn2021", "autumn2022",
		"january", "february", "march", "april", "may",
		"june", "july", "august", "september", "october",
		"november", "december", "monday", "tuesday", "wednesday",
		"thursday", "friday", "saturday", "sunday", "birthday",
		"friends", "family", "forever", "lovely", "lovely123",
		"loveme", "loveme1", "lovelove", "mylove", "mylove123",
		"angel", "angel123", "devil", "heaven", "hellohello",
		"chocolate", "cookie", "cookie123", "banana", "banana123",
		"orange", "orange123", "purple", "purple123", "yellow",
		"silver", "golden", "diamond", "diamond1", "paradise",
		"universe", "galaxy", "galaxy123", "rocket", "rocket123",
		"turtle", "turtle123", "turtledraw", "turtledraw123", "tortoise",
		"rabbit", "rabbit123", "panda", "panda123", "tiger",
		"tiger123", "lion", "lion123", "eagle", "eagle123",
		"phoenix", "phoenix1", "falcon", "falcon123", "dolphin",
		"dolphin1", "elephant", "elephant1", "butterfly", "butterfly1",
		"camera", "camera123", "music", "music123", "guitar",
		"guitar123", "piano", "piano123", "drummer", "singer",
		"artist", "artist123", "writer", "writer123", "doctor",
		"nurse", "teacher", "student", "student1", "school",
		"college", "university", "science", "physics", "chemistry",
		"biology", "mathematics", "computer123", "software", "hardware",
		"network", "network1", "server", "server123", "database",
		"database1", "windows", "windows1", "linux", "linux123",
		"android", "android1", "iphone", "iphone123", "apple123",
		"qwertyuiop123", "asdfghjkl123", "zxcvbnm123", "1qaz2wsx3edc", "qazwsxedc",
		"passpass", "asdfasdf", "qweqweqwe", "123123123", "321321321",
		"147258369", "159753", "159357", "789456123", "741852963",
	}
	m := make(map[string]struct{}, len(list))
	for _, s := range list {
		m[s] = struct{}{}
	}
	return m
}()

func isCommonWeakPassword(password string) bool {
	_, ok := commonWeakPasswords[lowerASCII(password)]
	return ok
}

// lowerASCII lowercases using the same semantics as the weak-password table
// lookup (full Unicode lowering is unnecessary for these ASCII entries but
// harmless for non-ASCII input).
func lowerASCII(s string) string {
	out := []rune(s)
	for i, r := range out {
		if r >= 'A' && r <= 'Z' {
			out[i] = r + ('a' - 'A')
		}
	}
	return string(out)
}
