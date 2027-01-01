module.exports = {
    getGenresMovies: require("./genres").getGenresMovies,
    getMovieByGenre: require("./bygenre").getMovieByGenre,
    getAdultSlugs: require("./bygenre").getAdultSlugs,
    isAdultGenreLabel: require("./bygenre").isAdultGenreLabel,
    getCountriesMovies: require("./country").getCountriesMovies,
    getMovieByCountry: require("./bycountry").getMovieByCountry,
    getYearsMovies: require("./years").getYearsMovies,
    getMovieByYears: require("./byyears").getMovieByYears,
    searchMovie: require("./search").searchMovie,
    latestMovies: require("./latest").latestMovies,
    populerMovies: require("./populer").populerMovies,
    streamMovies: require("./stream").streamMovies
};
