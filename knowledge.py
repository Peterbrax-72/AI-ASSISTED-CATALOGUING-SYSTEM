"""Built-in knowledge: well-known literary works that online catalogues often miss.

IMPORTANT: this data comes from general knowledge, NOT from the DDC schedules or a library
catalogue. Every record built from it is labelled "Built-in knowledge (unverified)" and needs
cataloguer review. Records the cataloguer approves can be saved to the local catalogue, which
then takes priority over this table.

DDC numbers for literature follow the 8xx pattern (language + form + period). The period is
taken from the AUTHOR's period, so it is stored per author.
"""
import re
import unicodedata

SOURCE = "Built-in knowledge (unverified)"

# form digit used by DDC for literature: fiction 3, drama 2, poetry 1
FORM_DIGIT = {"fiction": "3", "drama": "2", "poetry": "1"}
FORM_LABEL = {"fiction": "Fiction", "drama": "Drama", "poetry": "Poetry"}

# key -> (display name, literature prefix, period suffix or None, nationality note)
# prefix "82" = English literature, "81" = American literature.
AUTHORS = {
    "ngugi wa thiong o": ("Ngũgĩ wa Thiong'o", "82", ".914", "Kenyan"),
    "chinua achebe": ("Chinua Achebe", "82", ".914", "Nigerian"),
    "chimamanda ngozi adichie": ("Chimamanda Ngozi Adichie", "82", ".92", "Nigerian"),
    "wole soyinka": ("Wole Soyinka", "82", ".914", "Nigerian"),
    "tsitsi dangarembga": ("Tsitsi Dangarembga", "82", ".914", "Zimbabwean"),
    "ayi kwei armah": ("Ayi Kwei Armah", "82", ".914", "Ghanaian"),
    "ben okri": ("Ben Okri", "82", ".914", "Nigerian"),
    "alan paton": ("Alan Paton", "82", ".914", "South African"),
    "jane austen": ("Jane Austen", "82", ".7", "English"),
    "mary shelley": ("Mary Shelley", "82", ".7", "English"),
    "charles dickens": ("Charles Dickens", "82", ".8", "English"),
    "charlotte bronte": ("Charlotte Brontë", "82", ".8", "English"),
    "emily bronte": ("Emily Brontë", "82", ".8", "English"),
    "oscar wilde": ("Oscar Wilde", "82", ".8", "Irish"),
    "bram stoker": ("Bram Stoker", "82", ".8", "Irish"),
    "daniel defoe": ("Daniel Defoe", "82", ".5", "English"),
    "jonathan swift": ("Jonathan Swift", "82", ".5", "Irish"),
    "george orwell": ("George Orwell", "82", ".912", "English"),
    "aldous huxley": ("Aldous Huxley", "82", ".912", "English"),
    "j r r tolkien": ("J. R. R. Tolkien", "82", ".912", "English"),
    "william golding": ("William Golding", "82", ".914", "English"),
    "j k rowling": ("J. K. Rowling", "82", ".914", "English"),
    "william shakespeare": ("William Shakespeare", "82", ".33", "English"),
    "harper lee": ("Harper Lee", "81", ".54", "American"),
    "f scott fitzgerald": ("F. Scott Fitzgerald", "81", ".52", "American"),
    "ernest hemingway": ("Ernest Hemingway", "81", ".52", "American"),
    "john steinbeck": ("John Steinbeck", "81", ".52", "American"),
    "j d salinger": ("J. D. Salinger", "81", ".54", "American"),
    "toni morrison": ("Toni Morrison", "81", ".54", "American"),
    "herman melville": ("Herman Melville", "81", ".3", "American"),
    "khaled hosseini": ("Khaled Hosseini", "81", ".6", "American"),
}

# (title, author key, year, form, subject headings)
WORKS = [
    ("A Grain of Wheat", "ngugi wa thiong o", 1967, "fiction", ["Kenya -- History -- Mau Mau Emergency, 1952-1960 -- Fiction"]),
    ("Weep Not, Child", "ngugi wa thiong o", 1964, "fiction", ["Kenya -- History -- Mau Mau Emergency, 1952-1960 -- Fiction"]),
    ("The River Between", "ngugi wa thiong o", 1965, "fiction", ["Kikuyu (African people) -- Fiction", "Kenya -- Fiction"]),
    ("Petals of Blood", "ngugi wa thiong o", 1977, "fiction", ["Kenya -- Fiction"]),
    ("Things Fall Apart", "chinua achebe", 1958, "fiction", ["Igbo (African people) -- Fiction", "Nigeria -- Fiction"]),
    ("No Longer at Ease", "chinua achebe", 1960, "fiction", ["Nigeria -- Fiction"]),
    ("Arrow of God", "chinua achebe", 1964, "fiction", ["Igbo (African people) -- Fiction", "Nigeria -- Fiction"]),
    ("A Man of the People", "chinua achebe", 1966, "fiction", ["Nigeria -- Politics and government -- Fiction"]),
    ("Half of a Yellow Sun", "chimamanda ngozi adichie", 2006, "fiction", ["Nigeria -- History -- Civil War, 1967-1970 -- Fiction"]),
    ("Purple Hibiscus", "chimamanda ngozi adichie", 2003, "fiction", ["Nigeria -- Fiction"]),
    ("Americanah", "chimamanda ngozi adichie", 2013, "fiction", ["Nigerians -- United States -- Fiction"]),
    ("The Lion and the Jewel", "wole soyinka", 1963, "drama", ["Nigeria -- Drama"]),
    ("Death and the King's Horseman", "wole soyinka", 1975, "drama", ["Yoruba (African people) -- Drama"]),
    ("Nervous Conditions", "tsitsi dangarembga", 1988, "fiction", ["Zimbabwe -- Fiction"]),
    ("The Beautiful Ones Are Not Yet Born", "ayi kwei armah", 1968, "fiction", ["Ghana -- Fiction"]),
    ("The Famished Road", "ben okri", 1991, "fiction", ["Nigeria -- Fiction"]),
    ("Cry, the Beloved Country", "alan paton", 1948, "fiction", ["South Africa -- Race relations -- Fiction"]),
    ("Pride and Prejudice", "jane austen", 1813, "fiction", ["England -- Social life and customs -- 19th century -- Fiction"]),
    ("Emma", "jane austen", 1815, "fiction", ["England -- Social life and customs -- 19th century -- Fiction"]),
    ("Frankenstein", "mary shelley", 1818, "fiction", ["Scientists -- Fiction", "Monsters -- Fiction"]),
    ("Great Expectations", "charles dickens", 1861, "fiction", ["Orphans -- Fiction", "England -- Fiction"]),
    ("Oliver Twist", "charles dickens", 1838, "fiction", ["Orphans -- Fiction", "London (England) -- Fiction"]),
    ("A Tale of Two Cities", "charles dickens", 1859, "fiction", ["France -- History -- Revolution, 1789-1799 -- Fiction"]),
    ("Jane Eyre", "charlotte bronte", 1847, "fiction", ["Governesses -- Fiction"]),
    ("Wuthering Heights", "emily bronte", 1847, "fiction", ["England -- Fiction"]),
    ("The Picture of Dorian Gray", "oscar wilde", 1890, "fiction", ["Portraits -- Fiction"]),
    ("Dracula", "bram stoker", 1897, "fiction", ["Dracula, Count (Fictitious character) -- Fiction", "Vampires -- Fiction"]),
    ("Robinson Crusoe", "daniel defoe", 1719, "fiction", ["Castaways -- Fiction"]),
    ("Gulliver's Travels", "jonathan swift", 1726, "fiction", ["Voyages, Imaginary -- Fiction"]),
    ("Nineteen Eighty-Four", "george orwell", 1949, "fiction", ["Totalitarianism -- Fiction", "Dystopias -- Fiction"]),
    ("1984", "george orwell", 1949, "fiction", ["Totalitarianism -- Fiction", "Dystopias -- Fiction"]),
    ("Animal Farm", "george orwell", 1945, "fiction", ["Political satire", "Animals -- Fiction"]),
    ("Brave New World", "aldous huxley", 1932, "fiction", ["Dystopias -- Fiction"]),
    ("The Hobbit", "j r r tolkien", 1937, "fiction", ["Baggins, Bilbo (Fictitious character) -- Fiction", "Fantasy fiction"]),
    ("The Lord of the Rings", "j r r tolkien", 1954, "fiction", ["Middle Earth (Imaginary place) -- Fiction", "Fantasy fiction"]),
    ("Lord of the Flies", "william golding", 1954, "fiction", ["Boys -- Fiction", "Survival -- Fiction"]),
    ("Harry Potter and the Philosopher's Stone", "j k rowling", 1997, "fiction", ["Potter, Harry (Fictitious character) -- Fiction", "Wizards -- Fiction", "Fantasy fiction"]),
    ("Hamlet", "william shakespeare", 1603, "drama", ["Hamlet, Prince of Denmark (Legendary character) -- Drama"]),
    ("Macbeth", "william shakespeare", 1623, "drama", ["Macbeth, King of Scotland, -1057 -- Drama"]),
    ("Romeo and Juliet", "william shakespeare", 1597, "drama", ["Verona (Italy) -- Drama"]),
    ("Othello", "william shakespeare", 1622, "drama", ["Othello (Fictitious character) -- Drama"]),
    ("A Midsummer Night's Dream", "william shakespeare", 1600, "drama", ["Fairies -- Drama"]),
    ("Julius Caesar", "william shakespeare", 1623, "drama", ["Caesar, Julius -- Drama"]),
    ("The Merchant of Venice", "william shakespeare", 1600, "drama", ["Jews -- Italy -- Venice -- Drama"]),
    ("To Kill a Mockingbird", "harper lee", 1960, "fiction", ["Race relations -- Alabama -- Fiction", "Lawyers -- Fiction"]),
    ("The Great Gatsby", "f scott fitzgerald", 1925, "fiction", ["Rich people -- Fiction", "Long Island (N.Y.) -- Fiction"]),
    ("The Old Man and the Sea", "ernest hemingway", 1952, "fiction", ["Fishers -- Cuba -- Fiction"]),
    ("Of Mice and Men", "john steinbeck", 1937, "fiction", ["Migrant agricultural laborers -- Fiction", "California -- Fiction"]),
    ("The Catcher in the Rye", "j d salinger", 1951, "fiction", ["Teenage boys -- Fiction"]),
    ("Beloved", "toni morrison", 1987, "fiction", ["African American women -- Fiction", "Slavery -- Fiction"]),
    ("Moby-Dick", "herman melville", 1851, "fiction", ["Ahab, Captain (Fictitious character) -- Fiction", "Whaling -- Fiction"]),
    ("The Kite Runner", "khaled hosseini", 2003, "fiction", ["Afghanistan -- Fiction", "Friendship -- Fiction"]),
]


def norm(text):
    text = unicodedata.normalize("NFKD", str(text or ""))
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", text.lower())).strip()


def literature_ddc(author_key, form):
    """e.g. English fiction, author's period 1945-1999 -> 823.914."""
    _, prefix, period, _ = AUTHORS[author_key]
    return f"{prefix}{FORM_DIGIT[form]}{period}"


def lookup(query, limit=8):
    """Return knowledge records matching a title and/or an author. Never invents a work."""
    q = norm(query)
    if len(q) < 3:
        return []
    scored = []
    for title, akey, year, form, subjects in WORKS:
        t = norm(title)
        a = norm(AUTHORS[akey][0])
        a_ns, q_ns = a.replace(" ", ""), q.replace(" ", "")
        surname = a.split()[-1] if a.split() else a
        by_author = a_ns in q_ns or (len(surname) >= 4 and surname in q.split())
        score = 0
        if t == q or (len(t) >= 8 and t in q):
            score = 100
        elif len(q) >= 6 and q in t:
            score = 60
        if score and by_author:
            score += 20
        if not score and (q_ns == a_ns or (len(q) >= 4 and q == surname) or (by_author and len(q) <= len(a) + 3)):
            score = 30  # searching by author alone lists that author's works
        if score:
            scored.append((score, year, title, akey, form, subjects))
    scored.sort(key=lambda x: (-x[0], x[1]))
    out = []
    for score, year, title, akey, form, subjects in scored[:limit]:
        out.append({
            "title": title, "author": AUTHORS[akey][0], "year": year, "form": form,
            "ddc": literature_ddc(akey, form), "subjects": subjects, "author_key": akey,
            "nationality": AUTHORS[akey][3], "form_label": FORM_LABEL[form],
        })
    return out
